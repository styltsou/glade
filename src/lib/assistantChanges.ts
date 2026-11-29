/**
 * What an answer changes in the notes folder, carried out as the answer streams.
 *
 * Each SEARCH/REPLACE pair is applied the moment the agent finishes writing it, so an open note
 * changes step by step while the answer is still arriving. File actions (renames, moves, deletes) wait
 * for the finished answer, and those on files and folders also for the user's approval.
 * Every change keeps what Undo needs, and Undo runs in reverse order, so renames are put back
 * before the text inside the renamed notes.
 */
import { invoke } from "@tauri-apps/api/core";
import { assistantEditorFor, type AssistantSnapshot } from "@/lib/assistant";
import { applyPairs, approvalKind, completedPairs, matchNote, parseEdits, type ApprovalKind, type EditPair, type FileAction, type Rename } from "@/lib/assistantEdits";
import { relocatePath } from "@/lib/fileChanges";
import { movedScope, onNoteMove, type NoteMove } from "@/lib/noteMoves";
import { baseName, splitExtension } from "@/lib/paths";
import { useStore } from "@/store";
import type { NoteData } from "@/types";

/** A file action waiting for the user's yes, as the chat shows it. */
export interface ApprovalRequest { kind: ApprovalKind; target: "file" | "folder"; label: string }
/** Allow once, allow those kinds for the rest of this chat, always allow them, or refuse. */
export type ApprovalDecision = "once" | "chat" | "always" | "deny";
export type Approve = (requests: ApprovalRequest[]) => Promise<ApprovalDecision>;

const lastSegment = (path: string) => path.split("/").pop() ?? path;
const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
const into = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);

/** How a file action reads in the approval card. */
export function describeAction(action: FileAction): string {
  const what = action.target === "folder" ? "folder" : "note";
  switch (action.kind) {
    case "rename": return `Rename ${what} “${action.from}” to “${action.to}”`;
    case "move": return `Move ${what} “${action.from}” to ${action.into ? `“${action.into}”` : "the top level"}`;
    case "delete": return `Delete ${what} “${action.path}” (to the system trash)`;
    case "create": return `Create ${what} “${action.path}”`;
  }
}

/** One change an answer made. */
export interface AppliedEdit {
  /** "edit" (the default) changes a note's text; "rename" a title, file name or folder name; "move", "delete" and "create" act on files and folders. */
  kind?: "edit" | "rename" | "move" | "delete" | "create";
  target?: Rename["target"];
  /** The note (or, for a rename, where the item is now). */
  path: string;
  /** The name shown in the chat. */
  title: string;
  changes: number;
  /** Changes that could not be placed. */
  skipped?: number;
  /** "declined": the user did not allow it. */
  status: "applied" | "undone" | "failed" | "declined";
  error?: string;
  /**
   * What Undo and Redo need, absent when it cannot be undone: for an edit, the note's text before and after;
   * for a rename, the old and new name; for a move, the folder it left and the one it went to; for a delete, its path;
   * for a create, "" and the new note's text (a folder's is "" too).
   */
  before?: string;
  after?: string;
  /** For a rename of a file or folder, where it was. */
  fromPath?: string;
  /** Exact Markdown for title Undo, including a formatted heading or its absence. */
  beforeSource?: string;
  afterSource?: string;
}

/** Notes keep undo data only up to this size, so saved chats stay small. */
const MAX_UNDO = 200_000;

const describe = (cause: unknown) => String(cause instanceof Error ? cause.message : cause);

/** A note's current Markdown: the open editor's (unsaved changes included), else the file's. */
export async function currentSource(path: string): Promise<string> {
  const open = assistantEditorFor(path)?.snapshot();
  if (open) return open.content;
  return (await invoke<NoteData>("read_note", { path })).body;
}

/** Puts new Markdown in a note: through its open editor as one undo step, else on disk. */
export async function writeSource(path: string, source: string): Promise<void> {
  const editor = assistantEditorFor(path);
  if (editor) {
    if (!editor.applySource(source)) throw new Error("switch the note to rich-text editing and resolve any conflict, then ask again");
    return;
  }
  await invoke("write_note", { path, content: source });
}

/** The changes of one answer, applied while it streams. */
export class TurnChanges {
  private seen = new Set<string>();
  private byNote = new Map<string, AppliedEdit>();
  private list: AppliedEdit[] = [];
  private queue: Promise<void> = Promise.resolve();
  private moves: NoteMove[] = [];
  private unwatch: () => void;

  constructor(
    private notes: AssistantSnapshot[],
    private onChange: (edits: AppliedEdit[]) => void,
    private isActive: () => boolean = () => true,
    private scope = notes[0]?.scope ?? "",
  ) {
    this.unwatch = onNoteMove((move) => {
      if (move.scope !== this.scope) return;
      this.scope = movedScope(this.scope, move);
      this.moves.push(move);
      for (const edit of this.list) edit.path = relocatePath(edit.path, move.from, move.to);
      this.emit();
    });
  }

  private pathNow(path: string): string {
    return this.moves.reduce((at, move) => relocatePath(at, move.from, move.to), path);
  }

  private findNote(name: string): AssistantSnapshot | undefined {
    return matchNote(name, this.notes) ?? matchNote(name, this.notes.map((n) => ({ ...n, path: this.pathNow(n.path) })));
  }

  /** Applies the pairs the agent has finished writing so far. Call with the whole answer as it grows. */
  feed(text: string): void {
    for (const { key, note, pair } of completedPairs(text)) {
      if (this.seen.has(key)) continue;
      this.seen.add(key);
      this.queue = this.queue.then(() => this.applyPair(note, pair));
    }
  }

  /**
   * Waits for the pairs still being applied. A finished answer then has its file actions carried out
   * in order; renames of files and folders, moves and deletes first wait for the user's approval.
   */
  async finish(text: string, complete: boolean, approve?: Approve): Promise<AppliedEdit[]> {
    try {
      this.feed(text);
      await this.queue;
      if (!complete) return this.snapshot();
      const actions = parseEdits(text).actions;
      const gated = actions.filter((action) => approvalKind(action));
      let allowed = true;
      if (gated.length && approve && this.isActive()) {
        allowed = (await approve(gated.map((action) => ({ kind: approvalKind(action)!, target: action.target === "folder" ? "folder" : "file", label: describeAction(action) })))) !== "deny";
      }
      for (const action of actions) {
        if (!this.isActive()) break;
        if (approvalKind(action) && !allowed) this.decline(action);
        else if (action.kind === "rename") await this.rename(action);
        else if (action.kind === "move") await this.move(action);
        else if (action.kind === "create") await this.create(action);
        else await this.remove(action);
      }
      if (this.created) await useStore.getState().refreshTree();
      return this.snapshot();
    } finally {
      this.unwatch();
    }
  }

  private decline(action: FileAction): void {
    const path = action.kind === "delete" || action.kind === "create" ? action.path : action.from;
    this.list.push({ kind: action.kind, target: action.target, changes: 1, path, title: describeAction(action), status: "declined" });
    this.emit();
  }

  /** Where a file action applies now: an attached note, or a folder holding one. Null when it may not act there. */
  private actionPath(target: "file" | "folder" | "title", name: string): { path: string } | { error: string } {
    if (target === "folder") {
      const folder = this.pathNow(name.replace(/\/+$/, ""));
      if (!this.notes.some((n) => this.pathNow(n.path).startsWith(`${folder}/`))) return { error: "that folder holds none of the notes attached to the message" };
      return { path: folder };
    }
    const note = this.findNote(name);
    if (!note || note.path.startsWith("attachment:")) return { error: "that note was not attached to the message" };
    return { path: this.pathNow(note.path) };
  }

  private async move(action: Extract<FileAction, { kind: "move" }>): Promise<void> {
    const record = (edit: Omit<AppliedEdit, "kind" | "target" | "changes">) => {
      this.list.push({ kind: "move", target: action.target, changes: 1, ...edit });
      this.emit();
    };
    const at = this.actionPath(action.target, action.from);
    if ("error" in at) return record({ path: "", title: lastSegment(action.from), status: "failed", error: at.error });
    const from = at.path;
    const to = into(action.into, lastSegment(from));
    if (to === from) return record({ path: from, title: lastSegment(from), status: "failed", error: "it is already there" });
    try {
      const error = await useStore.getState().moveEntry(from, to, true);
      record(error
        ? { path: from, title: lastSegment(from), status: "failed", error }
        : { path: to, fromPath: from, title: lastSegment(from), status: "applied", before: parentOf(from), after: action.into });
    } catch (cause) {
      record({ path: from, title: lastSegment(from), status: "failed", error: describe(cause) });
    }
  }

  private async remove(action: Extract<FileAction, { kind: "delete" }>): Promise<void> {
    const record = (edit: Omit<AppliedEdit, "kind" | "target" | "changes">) => {
      this.list.push({ kind: "delete", target: action.target, changes: 1, ...edit });
      this.emit();
    };
    const at = this.actionPath(action.target, action.path);
    if ("error" in at) return record({ path: "", title: lastSegment(action.path), status: "failed", error: at.error });
    try {
      const error = await useStore.getState().deleteEntry(at.path);
      record(error
        ? { path: at.path, title: lastSegment(at.path), status: "failed", error }
        : { path: at.path, title: lastSegment(at.path), status: "applied", before: at.path, after: "" });
    } catch (cause) {
      record({ path: at.path, title: lastSegment(at.path), status: "failed", error: describe(cause) });
    }
  }

  private created = false;

  /**
   * Creates a folder, or a note with its text, anywhere in the open folder. Missing folders on the
   * way are created first, each recorded on its own so Undo removes them after the note.
   */
  private async create(action: Extract<FileAction, { kind: "create" }>): Promise<void> {
    const record = (edit: Omit<AppliedEdit, "kind" | "changes">) => {
      this.list.push({ kind: "create", changes: 1, ...edit });
      this.emit();
    };
    const path = creatablePath(action.path, action.target);
    const title = lastSegment(action.path.replace(/\/+$/, "")) || action.path;
    if ("error" in path) return record({ target: action.target, path: "", title, status: "failed", error: path.error });
    if (useStore.getState().target?.kind !== "folder") {
      return record({ target: action.target, path: "", title, status: "failed", error: "notes can only be created when a folder is open" });
    }
    const folders = path.path.split("/").slice(0, action.target === "folder" ? undefined : -1).map((_, i, parts) => parts.slice(0, i + 1).join("/"));
    try {
      const exists = folders.length ? await invoke<boolean[]>("paths_exist", { paths: folders }) : [];
      if (action.target === "folder" && exists[exists.length - 1]) return record({ target: "folder", path: path.path, title, status: "failed", error: "it already exists" });
      for (const [index, folder] of folders.entries()) {
        if (exists[index] || !this.isActive()) continue;
        await invoke("create_folder", { path: folder });
        this.created = true;
        record({ target: "folder", path: folder, title: lastSegment(folder), status: "applied", before: "", after: "" });
      }
      if (action.target === "folder" || !this.isActive()) return;
      const note = await invoke<NoteData>("create_note_with", { path: path.path, content: action.content });
      this.created = true;
      const keepUndo = action.content.length <= MAX_UNDO;
      record({ target: "file", path: note.path, title: note.title, status: "applied", before: "", after: keepUndo ? action.content : undefined });
    } catch (cause) {
      record({ target: action.target, path: "", title, status: "failed", error: describe(cause) });
    }
  }

  private snapshot(): AppliedEdit[] {
    return this.list.map((edit) => ({ ...edit }));
  }

  private emit(): void {
    this.onChange(this.snapshot());
  }

  private async applyPair(name: string, pair: EditPair): Promise<void> {
    if (!this.isActive()) return;
    const note = this.findNote(name);
    const key = note?.path ?? `unknown:${name}`;
    let entry = this.byNote.get(key);
    if (!entry) {
      entry = { path: note ? this.pathNow(note.path) : "", title: note?.title ?? name, changes: 0, status: "failed" };
      this.byNote.set(key, entry);
      this.list.push(entry);
    }
    const skip = (error: string) => {
      entry!.skipped = (entry!.skipped ?? 0) + 1;
      if (entry!.status === "failed") entry!.error = error;
      this.emit();
    };
    if (!note) return skip("that note was not attached to the message");
    if (note.path.startsWith("attachment:")) return skip("attached files cannot be edited");
    try {
      const path = this.pathNow(note.path);
      const source = await currentSource(path);
      if (!this.isActive()) return;
      const applied = applyPairs(source, [pair]);
      if (!applied.ok) return skip(applied.error);
      // If the user typed between pairs, do not fold that typing into the answer's Undo.
      if (entry.after !== undefined && entry.after !== source) {
        entry = { path, title: entry.title, changes: 0, status: "failed" };
        this.byNote.set(key, entry);
        this.list.push(entry);
      }
      await writeSource(path, applied.result);
      if (entry.changes === 0) entry.before = source;
      entry.changes += 1;
      entry.status = "applied";
      entry.error = undefined;
      entry.after = applied.result;
      // Too large to keep for Undo: the note's own undo still works while it is open.
      if (entry.before !== undefined && entry.before.length + applied.result.length > MAX_UNDO) {
        entry.before = undefined;
        entry.after = undefined;
      }
      this.emit();
    } catch (cause) {
      skip(describe(cause));
    }
  }

  private async rename(rename: Rename): Promise<void> {
    const store = useStore.getState();
    const record = (edit: Omit<AppliedEdit, "kind" | "target" | "changes">) => {
      this.list.push({ kind: "rename", target: rename.target, changes: 1, ...edit });
      this.emit();
    };
    try {
      if (rename.target === "folder") {
        const original = rename.from.replace(/\/+$/, "");
        const folder = this.pathNow(original);
        // Only folders that hold notes the agent was shown.
        if (!this.notes.some((n) => this.pathNow(n.path).startsWith(`${folder}/`))) {
          return record({ path: folder, title: rename.to, status: "failed", error: "that folder holds none of the notes attached to the message" });
        }
        let to = folder;
        const error = await store.renameFolder(folder, rename.to, (path) => { to = path; }, true);
        return record(error
          ? { path: folder, title: rename.to, status: "failed", error }
          : { path: to, fromPath: folder, title: rename.to, status: "applied", before: baseName(folder), after: rename.to });
      }
      const note = this.findNote(rename.from);
      if (!note || note.path.startsWith("attachment:")) {
        return record({ path: "", title: rename.to, status: "failed", error: "that note was not attached to the message" });
      }
      const path = this.pathNow(note.path);
      if (rename.target === "title") {
        const beforeSource = await currentSource(path);
        if (!this.isActive()) return;
        let to = path;
        const ok = await store.commitTitle(path, rename.to, (renamed) => { to = renamed; });
        if (!ok) return record({ path, title: rename.to, status: "failed", error: "the title could not be changed" });
        // Read the committed heading, even if React has not rendered the updated editor yet.
        const afterSource = (await invoke<NoteData>("read_note", { path: to })).body;
        const keepUndo = beforeSource.length + afterSource.length <= MAX_UNDO;
        record({ path: to, title: rename.to, status: "applied", before: keepUndo ? note.title : undefined, after: keepUndo ? rename.to : undefined,
          beforeSource: keepUndo ? beforeSource : undefined, afterSource: keepUndo ? afterSource : undefined });
        // The title action also names an untitled file; reverse that move before the heading.
        if (to !== path) {
          this.list.push({ kind: "rename", target: "file", changes: 1, path: to, fromPath: path, title: rename.to,
            status: "applied", before: splitExtension(path).stem, after: splitExtension(to).stem });
          this.emit();
        }
        return;
      }
      let to = path;
      const error = await store.renameFile(path, rename.to, (renamed) => { to = renamed; }, true);
      record(error
        ? { path, title: rename.to, status: "failed", error }
        : { path: to, fromPath: path, title: rename.to, status: "applied", before: splitExtension(path).stem, after: splitExtension(to).stem });
    } catch (cause) {
      record({ path: "", title: rename.to, status: "failed", error: describe(cause) });
    }
  }
}

/** A path the assistant may create: inside the open folder, no hidden or empty segments, and Markdown for a note (".md" is added when missing). */
export function creatablePath(raw: string, target: "file" | "folder"): { path: string } | { error: string } {
  const parts = raw.replace(/\\/g, "/").trim().replace(/^\.\/+/, "").split("/").map((part) => part.trim()).filter(Boolean);
  if (!parts.length || raw.trim().startsWith("/")) return { error: "give a path inside the notes folder" };
  if (parts.some((part) => part.startsWith("."))) return { error: "it can't go in a hidden folder or start with a dot" };
  if (target === "file" && !/\.(md|markdown|mdx)$/i.test(parts[parts.length - 1])) parts[parts.length - 1] += ".md";
  return { path: parts.join("/") };
}

const undoable = (edit: AppliedEdit) => (edit.status === "applied" || edit.status === "undone") && edit.before !== undefined && edit.after !== undefined;

export function canUndo(edits: AppliedEdit[]): boolean {
  return edits.some(undoable);
}

/** Reverses an answer's changes (renames first), or reapplies them in their first order. Never overwrites later work. */
export async function toggleChanges(edits: AppliedEdit[], scope?: string): Promise<AppliedEdit[]> {
  const undoing = edits.some((e) => e.status === "applied" && undoable(e));
  const result = edits.map((edit) => ({ ...edit }));
  const unwatch = onNoteMove((move) => {
    if (scope !== undefined && move.scope !== scope) return;
    if (scope !== undefined) scope = movedScope(scope, move);
    for (const edit of result) edit.path = relocatePath(edit.path, move.from, move.to);
  });
  const order = [...edits.keys()];
  if (undoing) order.reverse();
  try {
    for (const index of order) {
      const edit = result[index];
      const toggled = await toggle(edit, undoing);
      result[index] = { ...toggled, path: edit.path };
      // A failed rename leaves later operations in a different location than their source snapshots.
      if (toggled.kind !== undefined && toggled.kind !== "edit" && toggled.error) break;
    }
    return result;
  } finally {
    unwatch();
  }
}

async function toggle(edit: AppliedEdit, undoing: boolean): Promise<AppliedEdit> {
  if (edit.status !== (undoing ? "applied" : "undone") || !undoable(edit)) return edit;
  const done: AppliedEdit = { ...edit, status: undoing ? "undone" : "applied", error: undefined };
  try {
    if (edit.kind === "move") {
      // From wherever it is now, back to the folder it left (or again to the one it went to).
      const folder = undoing ? edit.before! : edit.after!;
      const error = await useStore.getState().moveEntry(edit.path, into(folder, lastSegment(edit.path)), true);
      return error ? { ...edit, error } : done;
    }
    if (edit.kind === "create") {
      const store = useStore.getState();
      if (edit.target === "folder") {
        // Only while it is still empty: anything put there since keeps it.
        await invoke(undoing ? "remove_empty_folder" : "create_folder", { path: edit.path });
      } else if (undoing) {
        // Only while it is as created; then to the trash, so nothing is lost even so.
        if (await currentSource(edit.path) !== edit.after) return { ...edit, error: "changed since, so it was left as is" };
        const error = await store.deleteEntry(edit.path);
        if (error) return { ...edit, error };
      } else {
        await invoke("create_note_with", { path: edit.path, content: edit.after });
      }
      await store.refreshTree();
      return done;
    }
    if (edit.kind === "delete") {
      if (undoing) {
        await invoke("restore_entry", { path: edit.path });
        await useStore.getState().refreshTree();
        return done;
      }
      const error = await useStore.getState().deleteEntry(edit.path);
      return error ? { ...edit, error } : done;
    }
    if (edit.kind !== "rename" || (edit.target === "title" && edit.beforeSource !== undefined && edit.afterSource !== undefined)) {
      const before = edit.beforeSource ?? edit.before!;
      const after = edit.afterSource ?? edit.after!;
      const [from, to] = undoing ? [after, before] : [before, after];
      if (await currentSource(edit.path) !== from) return { ...edit, error: "changed since, so it was left as is" };
      await writeSource(edit.path, to);
      return done;
    }
    const store = useStore.getState();
    const name = undoing ? edit.before! : edit.after!;
    if (edit.target === "title") {
      return (await store.commitTitle(edit.path, name)) ? done : { ...edit, error: "the title could not be changed back" };
    }
    // Every record follows moves, including a folder rename that could not be undone.
    const at = edit.path;
    const rename = edit.target === "folder" ? store.renameFolder : store.renameFile;
    const error = await rename(at, name, undefined, true);
    return error ? { ...edit, error } : done;
  } catch (cause) {
    return { ...edit, error: describe(cause) };
  }
}
