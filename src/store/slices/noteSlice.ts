import { readNote } from "@/lib/readNote";
import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { offerLinkUpdates } from "@/lib/linkUpdates";
import { changeFiles, isWithin, openEditorsFor, relocatePath, scheduleWrite } from "@/lib/fileChanges";
import * as T from "@/lib/tabs";
import { mapCards } from "./homeSlice";
import { isAbsolutePath } from "@/lib/links";
import { baseName, dirName, isPdfPath, isUntitled } from "@/lib/paths";
import type { PageNote } from "@/lib/webPage";
import { splitNoteTitle } from "@/lib/noteTitle";
import { headingText } from "@/lib/pastedNote";
import { noteDate } from "@/lib/calendar";
import { BOARD_KEY, isBoardNote, NEW_BOARD, NEW_BOARD_BODY } from "@/lib/board";
import { notifyNoteMove } from "@/lib/noteMoves";
import type { VaultEntry, NoteData, PropertyValue } from "@/types";

export interface MissingLink {
  from: string;
  href: string;
  abs: string;
  outside: boolean;
}
import { 
  addEntryToTree, 
  removeEntryFromTree, 
  moveEntryInTree, 
  updateEntryInTree 
} from "@/lib/tree";

export interface NoteSlice {
  selectNote: (path: string, partial?: Partial<NoteData>) => Promise<void>;
  /** Load a note into the cache and make it the active note (tab state is set by the caller). */
  loadNote: (path: string, partial?: Partial<NoteData>) => Promise<void>;
  saveNote: (path: string, content: string, force?: boolean) => Promise<void>;
  /**
   * Counts Glade's own saves. The watcher stays quiet about them (no rescan), so views that depend
   * on other notes' content, such as backlinks, follow this instead.
   */
  savedVersion: number;
  /** Re-read a note from disk and replace what is shown (body included). */
  reloadNote: (path: string) => Promise<void>;
  /** Resolves to where the note is, or null when it couldn't be made. */
  createNote: (folder?: string, content?: string, mode?: T.OpenMode) => Promise<string | null>;
  createBoard: (folder?: string) => Promise<string | null>;
  /** Turn an empty note into a board. A title it has becomes the file name. */
  makeBoard: (path: string) => Promise<void>;
  /** A note's text without its properties, with what is typed but not saved yet; null when it can't be read. */
  noteText: (path: string) => Promise<string | null>;
  /**
   * Put a whole new text in a note, if it still says `expected`. Properties are added, and
   * ones it has already are kept. Resolves to whether it did.
   */
  replaceNote: (path: string, expected: string, note: PageNote) => Promise<boolean>;
  /** Show a note the backend just wrote in the file tree and the folder overview. */
  addCreatedNote: (note: NoteData) => void;
  /** A just created note whose title field should take the keyboard. */
  focusTitlePath: string | null;
  clearFocusTitle: () => void;
  /** A just created note whose text should take the keyboard, as its name is its title already. */
  focusBodyPath: string | null;
  clearFocusBody: () => void;
  /**
   * Set a note's title (its H1; null leaves it as it is). An untitled note's
   * file is then named after it, that once. Resolves to whether it was saved.
   */
  commitTitle: (path: string, title: string | null, onRenamed?: (to: string) => void) => Promise<boolean>;
  /**
   * An editor stopped showing a note (its tab closed or went to another note),
   * once `saved` has written what it held. A note made in this session and left
   * empty is removed, rather than left behind as an empty file, and so is a daily
   * note that still says just what it was made with. An untitled one that got a
   * title in its body is named after it.
   */
  leaveNote: (path: string, content: string, saved?: Promise<unknown> | null) => Promise<void>;
  /** Rename and report the new path. Chat waits for link updates without a separate prompt. */
  /**
   * Another program renamed or moved a note or folder: tabs, editors, chats and references
   * follow it as they would a rename made in Glade. Links in other notes are left as they are.
   */
  followExternalMove: (from: string, to: string) => Promise<void>;
  renameFile: (path: string, name: string, onRenamed?: (to: string) => void, updateLinks?: boolean) => Promise<string | null>;
  renameFolder: (path: string, newName: string, onRenamed?: (to: string) => void, updateLinks?: boolean) => Promise<string | null>;
  duplicateNote: (path: string) => Promise<void>;
  /** Moves it to the system trash. Resolves to an error message, or null. */
  deleteEntry: (path: string) => Promise<string | null>;
  createFolder: (path: string) => Promise<void>;
  /** The same, for a place that says itself what went wrong. */
  makeFolder: (path: string) => Promise<void>;
  updateNoteTags: (tags: string[], path?: string) => Promise<void>;
  /** Resolves to an error message, or null. `updateLinks` fixes links without asking. */
  moveEntry: (fromPath: string, toPath: string, updateLinks?: boolean) => Promise<string | null>;
  tocOpen: Record<string, boolean>;
  toggleToc: (path: string) => void;
  tocInitialized: Record<string, boolean>;
  markTocInitialized: (path: string) => void;
  tocWidth: number;
  setTocWidth: (width: number) => void;
  /** The panel of the notes that link here and that this one links to, per note. */
  referencesOpen: Record<string, boolean>;
  referencesWidth: number;
  setReferencesWidth: (width: number) => void;
  toggleReferences: (path: string) => void;
  noteEditMode: Record<string, boolean>;
  setNoteEditMode: (path: string, isEditMode: boolean) => void;
  isRawMode: Record<string, boolean>;
  toggleRawMode: (path: string) => void;
  mermaidFullscreenOpen: boolean;
  setMermaidFullscreenOpen: (open: boolean) => void;
  /** Properties panel collapsed, per note (missing = expanded). */
  propertiesCollapsed: Record<string, boolean>;
  toggleProperties: (path: string) => void;
  /** The note whose properties section should start a new-property row. */
  addPropertyPath: string | null;
  setAddPropertyPath: (path: string | null) => void;
  /** Re-read a note's frontmatter-derived fields without touching its body. */
  /** Follow a link to a note, in the active tab (Back returns from it). */
  linkNavigate: (path: string) => Promise<void>;
  missingLink: MissingLink | null;
  /** The section a followed link named, until the editor showing that note has scrolled to it. */
  pendingSection: { path: string; section: string } | null;
  showSection: (path: string, section: string | null) => void;
  setMissingLink: (link: MissingLink | null) => void;
  refreshNoteMeta: (path: string) => Promise<void>;
  applyNoteMeta: (note: NoteData) => void;
  setProperty: (key: string, value: PropertyValue, path?: string, mode?: "create" | "update") => Promise<void>;
  renameProperty: (key: string, newKey: string, path: string) => Promise<void>;
  removeProperty: (key: string, path?: string) => Promise<void>;
  setFrontmatterText: (text: string, path?: string) => Promise<void>;
}

import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import type { StoreState } from "../index";

/** Notes created while this root is open: only these are removed when left empty. */
const freshNotes = new Set<string>();

/** The same for notes that were made with a name: their paths, and the text they got. */
const freshText = new Map<string, string>();
/** Folders that were made for those notes. */
const freshFolders = new Set<string>();

export function keepFresh(path: string, text: string, folders: string[]): void {
  freshText.set(path, text);
  for (const folder of folders) freshFolders.add(folder);
}

/** None of these in `scope` are removed any more, as the notes there were deleted. */
function forgetFresh(scope: string): void {
  for (const fresh of [freshNotes, freshText, freshFolders]) {
    for (const path of [...fresh.keys()]) if (isWithin(path, scope)) fresh.delete(path);
  }
}

/** They follow a move, but one that was given another name is kept, like its old path for another note. */
function moveFresh(from: string, to: string): void {
  const notes = [...freshNotes].filter((path) => isWithin(path, from));
  const texts = [...freshText].filter(([path]) => isWithin(path, from));
  const folders = [...freshFolders].filter((path) => path !== from && isWithin(path, from));
  forgetFresh(from);
  const moved = (path: string) => relocatePath(path, from, to);
  const kept = (path: string) => baseName(moved(path)) !== baseName(path);
  for (const path of notes) if (!kept(path)) freshNotes.add(moved(path));
  for (const [path, text] of texts) if (!kept(path)) freshText.set(moved(path), text);
  for (const path of folders) freshFolders.add(moved(path));
}

/** Settles once no such note is being removed any more, nor one deleted, so one can be made again under its name. */
let discards: Promise<unknown> = Promise.resolve();
export const discardsDone = () => discards;

/** Notes on their way out: already gone from the lists, though their files may still be there. */
const leaving = new Set<string>();
export const withoutLeaving = (entries: VaultEntry[]) => [...leaving].reduce(removeEntryFromTree, entries);

/** Whether a note's text is all it was made with. Its properties are only looked at when its file is removed. */
const saysJust = (made: string, body: string) => made.endsWith(body) && /^(---\n[^]*?\n---\s*)?$/.test(made.slice(0, made.length - body.length));

/** Whether a note is still what Glade made in this session, and would go when it is left. */
function untouched(path: string, body: string): boolean {
  const made = freshText.get(path);
  return made !== undefined ? saysJust(made, body) : freshNotes.has(path) && !body.trim();
}

/**
 * What the tabs going to `next` leaves behind. Notes that will be removed for it go out of sight with
 * that same change, or what is shown instead would list them first. `unseen` were left before their
 * editor was there to say so.
 */
export function notesLeft(state: StoreState, next: T.TabsState): { entries?: VaultEntry[]; unseen: string[] } {
  const unseen: string[] = [];
  let hidden = false;
  for (const { path } of state.tabsState.groups.map(T.activeTabOf)) {
    if (path === null || !(freshText.has(path) || freshNotes.has(path)) || T.findOpen(next, path)) continue;
    const editors = openEditorsFor(path);
    if (!editors.length) unseen.push(path);
    else if (editors.every((editor) => !editor.blocked() && untouched(path, editor.content()))) {
      leaving.add(path);
      hidden = true;
    }
  }
  return { ...(hidden && { entries: withoutLeaving(state.entries) }), unseen };
}

/** The most recently requested note; stale reads must not replace it. */
let latestSelect = "";

/** Relative note paths and pending selections belong to the root being left. */
export function resetNoteSession(): void {
  freshNotes.clear();
  freshText.clear();
  freshFolders.clear();
  leaving.clear();
  latestSelect = "";
}

/** A note that was just made, as the file tree lists it. */
const entryOf = (note: NoteData): VaultEntry => ({
  id: note.id,
  name: note.title,
  path: note.path,
  is_dir: false,
  children: [],
  modified: note.updated,
  created_at: note.created,
  tags: note.tags,
  date: noteDate(note),
});

/** The tree with a note's `date` as it is now: Glade's own changes don't read the folder again. */
function entriesWithDate(entries: VaultEntry[], note: NoteData): VaultEntry[] {
  const entry = findEntryByPath(entries, note.path);
  const date = noteDate(note);
  return entry && (entry.date ?? null) !== date ? updateEntryInTree(entries, note.path, { date }) : entries;
}

const errorText = (e: unknown) => String(e).replace(/^(Error|Invalid path): /, "");

/** Every piece of state that refers to a note or folder by path, after a move. */
function movedState(s: StoreState, from: string, to: string): Partial<StoreState> {
  const move = (path: string) => relocatePath(path, from, to);
  const moveKeys = <V,>(map: Record<string, V>): Record<string, V> =>
    Object.fromEntries(Object.entries(map).map(([path, value]) => [move(path), value]));
  return {
    // A window showing one file follows it; an open Rename dialog does too.
    target: s.target?.kind === "file" ? { ...s.target, path: move(s.target.path) } : s.target,
    renamePath: s.renamePath === null ? null : move(s.renamePath),
    tabsState: T.renamePath(s.tabsState, from, to),
    closedTabs: T.renameClosed(s.closedTabs, from, to),
    recentPaths: s.recentPaths.map(move),
    expandedFolders: s.expandedFolders.map(move),
    pinnedNotePaths: s.pinnedNotePaths.map(move),
    currentFolder: s.currentFolder === null ? null : move(s.currentFolder),
    folderNotes: moveKeys(s.folderNotes),
    noteEditMode: moveKeys(s.noteEditMode),
    noteScrollPositions: moveKeys(s.noteScrollPositions),
    isRawMode: moveKeys(s.isRawMode),
    tocOpen: moveKeys(s.tocOpen),
    tocInitialized: moveKeys(s.tocInitialized),
    referencesOpen: moveKeys(s.referencesOpen),
    propertiesCollapsed: moveKeys(s.propertiesCollapsed),
    webPages: moveKeys(s.webPages),
  };
}

type SetState = Parameters<StateCreator<StoreState>>[0];
type GetState = Parameters<StateCreator<StoreState>>[1];

/** The file operations the note actions share. */
function createFileOps(set: SetState, get: GetState) {
  const readNote = (path: string) => invoke<NoteData>("read_note", { path });

  const writeNote = async (path: string, content: string, force = false) => {
    await invoke("write_note", { path, content, force });
    const note = await readNote(path);
    const before = get().noteCache[path] ?? (get().activeNote?.path === path ? get().activeNote : null);
    const tagsChanged = !!before && (before.tags ?? []).join("\u0000") !== (note.tags ?? []).join("\u0000");
    set((state: StoreState) => ({
      activeNote: state.activeNote?.path === path ? note : state.activeNote,
      noteCache: { ...state.noteCache, [path]: note },
      vaultError: null,
      savedVersion: state.savedVersion + 1,
      // Only this note's entry needs its tags and date; nothing else is rescanned.
      entries: entriesWithDate(tagsChanged ? updateEntryInTree(state.entries, path, { tags: note.tags }) : state.entries, note),
    }));
    if (tagsChanged) void get().loadTags();
  };

  /** Change files without losing or undoing what open editors hold. */
  const changeOpenFiles = (scope: string | null, apply: () => Promise<string | null>, alreadyMoved = false) => {
    const target = get().target;
    const assistantScope = target ? `${target.kind}:${target.path}` : "";
    return changeFiles<NoteData>({
      scope,
      apply,
      alreadyMoved,
      save: writeNote,
      read: readNote,
      commit: (to, notes) => {
        set((state: StoreState) => {
          // Cached copies of what changed are stale; only the re-read ones stay.
          // So is anything cached for a name the moved file now has.
          const noteCache = Object.fromEntries(
            Object.entries(state.noteCache).filter(
              ([path]) => !isWithin(path, scope) && !(to !== null && isWithin(path, to)),
            ),
          );
          for (const [path, note] of notes) noteCache[path] = note;

          const moved = scope !== null && to !== null && to !== scope;
          let activeNote = state.activeNote;
          if (activeNote && isWithin(activeNote.path, scope)) {
            const path = moved ? relocatePath(activeNote.path, scope, to) : activeNote.path;
            activeNote = notes.get(path) ?? { ...activeNote, id: path, path };
          }
          return { ...(moved ? movedState(state, scope, to) : {}), noteCache, activeNote };
        });
        if (scope !== null && to !== null && to !== scope) {
          moveFresh(scope, to);
          void get().followDailyMove();
        }
        if (scope !== null && to !== null) notifyNoteMove({ scope: assistantScope, from: scope, to });
      },
    });
  };

  /**
   * After `from` became `to`: refresh the tree, then fix links to it, asking
   * first unless Glade chose the new name itself. A window showing one file
   * has no folder to look for links in.
   */
  const afterMove = async (from: string, to: string, confirm = true) => {
    await get().refreshTree();
    if (get().target?.kind === "file") return;
    await offerLinkUpdates(
      from,
      to,
      async (update) => {
        await changeOpenFiles(null, async () => {
          await update();
          return null;
        });
      },
      confirm,
    );
  };

  /** Forget a note whose file has just been removed, having nothing in it. */
  const dropNote = (path: string) => {
    leaving.delete(path);
    set((state: StoreState) => {
      const noteCache = { ...state.noteCache };
      delete noteCache[path];
      const idToPath = Object.fromEntries(Object.entries(state.idToPath).filter(([, p]) => p !== path));
      return {
        entries: removeEntryFromTree(state.entries, path),
        noteCache,
        idToPath,
        folderNotes: mapCards(state.folderNotes, (cards) => cards.filter((n) => n.path !== path)),
        closedTabs: T.removeClosed(state.closedTabs, path),
        // Not open anywhere, but tabs may still be able to go back to it.
        tabsState: T.removePath(state.tabsState, path),
      };
    });
  };

  /** Remove a note that still says just what Glade made it with, and the folders made for it. */
  const discardUntouched = async (path: string, text: string): Promise<boolean> => {
    const folders = [...freshFolders].filter((folder) => isWithin(path, folder)).sort((a, b) => a.length - b.length);
    try {
      if (!(await invoke<boolean>("discard_untouched_note", { path, content: text, folders }))) return false;
    } catch {
      return false;
    }
    freshText.delete(path);
    dropNote(path);
    if (folders.length) await get().loadVault();
    return true;
  };

  /** Remove a note that was left as it was made, or name its file after the title it got. */
  const removeOrName = async (path: string, content: string, saved?: Promise<unknown> | null) => {
    try {
      await saved;
    } catch {
      return; // Not written: nothing to judge it by.
    }
    // Still shown somewhere else.
    if (T.findOpen(get().tabsState, path)) return;

    const made = freshText.get(path);
    if (made !== undefined) {
      const discard = discardUntouched(path, made);
      discards = Promise.all([discards, discard]);
      if ((await discard) || !isUntitled(path)) return;
    }

    if (!content.trim()) {
      if (!freshNotes.has(path)) return;
      try {
        if (!(await invoke<boolean>("discard_empty_note", { path }))) return;
      } catch {
        return;
      }
      freshNotes.delete(path);
      dropNote(path);
      return;
    }

    if (splitNoteTitle(content).heading) await get().commitTitle(path, null);
  };

  return { writeNote, changeOpenFiles, afterMove, removeOrName };
}

export const createNoteSlice: StateCreator<StoreState, [], [], NoteSlice> = (set, get) =>
  noteActions(set, get, createFileOps(set, get));

const noteActions = (
  set: SetState,
  get: GetState,
  { writeNote, changeOpenFiles, afterMove, removeOrName }: ReturnType<typeof createFileOps>,
): NoteSlice => ({
  selectNote: async (path: string, partial?: Partial<NoteData>) => {
    await get().openNote(path, "active", partial);
  },

  loadNote: async (path: string, partial?: Partial<NoteData>) => {
    latestSelect = path;
    if (isPdfPath(path)) {
      set({ activeNote: null, currentFolder: null, vaultError: null });
      return;
    }
    const target = get().target;
    const filesVersion = get().filesVersion;
    const { noteCache } = get();
    set((state: StoreState) => ({ noteLoadErrors: { ...state.noteLoadErrors, [path]: "" } }));
    
    if (partial || noteCache[path]) {
      const cached = noteCache[path];
      set({ 
        activeNote: {
          id: partial?.id || cached?.id || "",
          path,
          title: partial?.title || cached?.title || path.split("/").pop()?.replace(".md", "") || "Untitled",
          body: cached?.body || "",
          tags: partial?.tags || cached?.tags || [],
          preview: partial?.preview || cached?.preview || "",
          created: cached?.created || null,
          updated: cached?.updated || null,
          ...partial,
        } as NoteData,
        vaultError: null,
        currentFolder: null
      });
    }

    try {
      const note = await readNote(path, target ? `${target.kind}:${target.path}` : "", filesVersion);
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      
      set((state: StoreState) => ({ 
        noteCache: { ...state.noteCache, [path]: note } 
      }));

      // Show it unless another note was requested while this one was loading.
      // (Callers without preview data, e.g. link navigation and loose files,
      // have no placeholder note yet, so the read result is what appears.)
      if (latestSelect === path) {
        set({ activeNote: note, currentFolder: null, vaultError: null });
      }
    } catch (e) {
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      set((state: StoreState) => ({ noteLoadErrors: { ...state.noteLoadErrors, [path]: String(e) } }));
    }
  },

  reloadNote: async (path: string) => {
    const blocked = () => openEditorsFor(path).some((editor) => editor.unsaved() || editor.blocked());
    if (blocked()) return;
    const { target, filesVersion } = get();
    const previous = get().noteCache[path] ?? get().activeNote;
    try {
      const note = await invoke<NoteData>("read_note", { path });
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      if (blocked()) {
        if (note.body !== previous?.body) {
          const abs = isAbsolutePath(path) ? path : `${target?.path ?? ""}/${path}`;
          get().handleExternalChange({ path: abs, kind: "modified" });
        } else {
          // A different file triggered this refresh; keep typing and adopt fresh properties only.
          get().applyNoteMeta(note);
        }
        return;
      }
      set((state: StoreState) => ({
        noteCache: { ...state.noteCache, [path]: note },
        activeNote: state.activeNote?.path === path ? note : state.activeNote,
      }));
    } catch (cause) {
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      if (String(cause).startsWith("Not found")) {
        const abs = isAbsolutePath(path) ? path : `${target?.path ?? ""}/${path}`;
        get().handleExternalChange({ path: abs, kind: "removed" });
      }
    }
  },

  savedVersion: 0,

  saveNote: (path: string, content: string, force?: boolean) =>
    scheduleWrite(path, async (current) => {
      try {
        await writeNote(current, content, force);
      } catch (e) {
        set({ vaultError: String(e) });
        // The file changed or went away since it was loaded: let the editor
        // ask, instead of silently overwriting it or bringing it back.
        const changed = String(e).startsWith("Conflict");
        if (changed || String(e).startsWith("Not found")) {
          const root = get().target;
          const abs = isAbsolutePath(current) ? current : `${root?.path ?? ""}/${current}`;
          get().handleExternalChange({ path: abs, kind: changed ? "modified" : "removed" });
        }
        throw e;
      }
    }),

  createBoard: (folder?: string) => get().createNote(folder, NEW_BOARD),

  makeBoard: async (path: string) => {
    const body = await get().noteText(path);
    if (body === null) return;
    const title = splitNoteTitle(body);
    if (title.body.trim()) return;
    let to = path;
    try {
      if (title.heading) {
        const failed = await get().renameFile(path, headingText(title.heading), (renamed) => { to = renamed; });
        if (failed) throw failed;
      }
      await changeOpenFiles(to, async () => {
        await invoke("write_note", { path: to, content: NEW_BOARD_BODY, force: false });
        await invoke("set_property", { path: to, key: BOARD_KEY, value: { kind: "scalar", value: "board" } });
        return to;
      });
    } catch (e) {
      toast.error("Couldn't make a board", { description: errorText(e) });
    }
  },

  createNote: async (folder?: string, content?: string, mode = "active") => {
    try {
      let note = await invoke<NoteData>("create_note", { folder: folder ?? null });
      if (content) {
        await invoke("write_note", { path: note.path, content, force: false });
        note = await invoke<NoteData>("read_note", { path: note.path });
      }
      // A loose file's window has that file's folder as its backend root, but it
      // shows absolute paths: the note made there is addressed the same way.
      const target = get().target;
      if (target?.kind === "file" && !isAbsolutePath(note.path)) {
        const dir = dirName(target.path);
        note.path = dir.endsWith("/") ? `${dir}${note.path}` : `${dir}/${note.path}`;
        note.id = note.path;
      }

      const newEntries = addEntryToTree(get().entries, folder, entryOf(note));
      freshNotes.add(note.path);

      set((state: StoreState) => ({
        entries: newEntries,
        idToPath: { ...state.idToPath, [note.id]: note.path },
        noteCache: { ...state.noteCache, [note.path]: note },
        vaultError: null
      }));
      get().hideHome();
      // Straight to typing: the title first, then the body.
      set((state: StoreState) => ({
        focusTitlePath: note.path,
        noteEditMode: { ...state.noteEditMode, [note.path]: true },
        isRawMode: { ...state.isRawMode, [note.path]: false },
      }));
      await get().openNote(note.path, mode, note);
      return note.path;
    } catch (e) {
      set({ vaultError: String(e) });
      toast.error("Couldn't create the note", { description: errorText(e) });
      return null;
    }
  },

  noteText: async (path: string) => {
    let text: string | null = null;
    try {
      // Not a change, but it saves what is waiting first.
      await changeOpenFiles(path, async () => {
        text = (await invoke<NoteData>("read_note", { path })).body;
        return path;
      });
    } catch {
      return null;
    }
    return text;
  },

  replaceNote: async (path: string, expected: string, { body, properties }: PageNote) => {
    let replaced = false;
    await changeOpenFiles(path, async () => {
      // Checked again when it is run again: what was typed meanwhile has been saved over it.
      const { body: now } = await invoke<NoteData>("read_note", { path });
      replaced = now.trim() === expected.trim();
      if (!replaced) return path;
      await invoke("write_note", { path, content: body, force: false });
      for (const [key, value] of properties) {
        await invoke("set_property", { path, key, value: { kind: "scalar", value }, mode: "create" }).catch(() => {});
      }
      return path;
    });
    return replaced;
  },

  addCreatedNote: (note: NoteData) => {
    // A file outside the open folder has no place in its tree.
    if (!isAbsolutePath(note.path)) {
      set((state: StoreState) => ({
        entries: addEntryToTree(state.entries, note.path.includes("/") ? dirName(note.path) : undefined, entryOf(note)),
        idToPath: { ...state.idToPath, [note.id]: note.path },
      }));
      void get().loadFolderNotes();
    }
    set((state: StoreState) => ({ noteCache: { ...state.noteCache, [note.path]: note } }));
  },

  focusTitlePath: null,
  clearFocusTitle: () => set({ focusTitlePath: null }),
  focusBodyPath: null,
  clearFocusBody: () => set({ focusBodyPath: null }),

  commitTitle: async (path: string, title: string | null, onRenamed?: (to: string) => void) => {
    // A board's name is its file name: an H1 would be another column in Obsidian.
    if (title !== null) {
      const note = get().noteCache[path] ?? (await invoke<NoteData>("read_note", { path }).catch(() => null));
      if (isBoardNote(note) && !splitNoteTitle(note!.body).heading) {
        const failed = await get().renameFile(path, title, onRenamed);
        if (failed) toast.error("Couldn't change the title", { description: failed });
        return !failed;
      }
    }
    if (title !== null) {
      set({ entries: updateEntryInTree(get().entries, path, { name: title }) });
      try {
        await changeOpenFiles(path, async () => {
          await invoke("set_note_title", { path, title });
          return path;
        });
      } catch (e) {
        await get().loadVault();
        set({ vaultError: String(e) });
        toast.error("Couldn't change the title", { description: errorText(e) });
        return false;
      }
    }

    // A step of its own: a rewrite may be redone over what was typed meanwhile,
    // a rename may not.
    let to = path;
    if (isUntitled(path)) {
      try {
        to = (await changeOpenFiles(path, () => invoke<string>("name_untitled_note", { path })))!;
      } catch (e) {
        toast.error("Couldn't name the file", { description: errorText(e) });
      }
    }
    onRenamed?.(to);
    if (to !== path) await afterMove(path, to, false);
    else if (title !== null) void get().refreshTree();
    return true;
  },

  leaveNote: async (path: string, content: string, saved?: Promise<unknown> | null) => {
    if (!isUntitled(path) && !freshText.has(path)) return;
    if (!leaving.has(path) && !T.findOpen(get().tabsState, path) && untouched(path, content)) {
      leaving.add(path);
      set((state: StoreState) => ({ entries: removeEntryFromTree(state.entries, path) }));
    }
    try {
      await removeOrName(path, content, saved);
    } finally {
      // It stays after all.
      if (leaving.delete(path)) await get().loadVault();
    }
  },

  followExternalMove: async (from: string, to: string) => {
    try {
      await changeOpenFiles(from, async () => {
        await invoke("follow_external_move", { from, to }).catch(() => {});
        return to;
      }, true);
    } finally {
      await get().refreshTree();
    }
  },

  renameFile: async (path: string, name: string, onRenamed?: (to: string) => void, updateLinks = false) => {
    try {
      const to = (await changeOpenFiles(path, () => invoke<string>("rename_note_file", { path, name })))!;
      onRenamed?.(to);
      // Not awaited: the dialog closes before the question about links.
      if (to !== path) {
        if (updateLinks) await afterMove(path, to, false);
        else void afterMove(path, to);
      }
      return null;
    } catch (e) {
      return errorText(e);
    }
  },

  renameFolder: async (path: string, newName: string, onRenamed?: (to: string) => void, updateLinks = false) => {
    try {
      const to = (await changeOpenFiles(path, () => invoke<string>("rename_folder", { path, newName })))!;
      onRenamed?.(to);
      if (to !== path) {
        if (updateLinks) await afterMove(path, to, false);
        else void afterMove(path, to);
      }
      return null;
    } catch (e) {
      return errorText(e);
    }
  },

  duplicateNote: async (path: string) => {
    try {
      const note = await invoke<NoteData>("duplicate_note", { path });
      
      const parentPath = note.path.includes('/') 
        ? note.path.substring(0, note.path.lastIndexOf('/'))
        : undefined;
      
      const newEntries = addEntryToTree(get().entries, parentPath, entryOf(note));
      set({ entries: newEntries });
      get().loadFolderNotes();
      
      await get().selectNote(note.path);
    } catch (e) {
      set({ vaultError: String(e) });
    }
  },

  deleteEntry: async (path: string) => {
    const remains = (other: string) => !isWithin(other, path);
    // Its editor closes now, and would remove an untouched one for good before it is in the trash.
    forgetFresh(path);
    set((state: StoreState) => ({
      entries: removeEntryFromTree(state.entries, path),
      // Without this, a day's deleted note would be opened instead of made again.
      idToPath: Object.fromEntries(Object.entries(state.idToPath).filter(([, p]) => remains(p))),
      activeNote: state.activeNote && !remains(state.activeNote.path) ? null : state.activeNote,
      noteCache: Object.fromEntries(Object.entries(state.noteCache).filter(([p]) => remains(p))),
      pinnedNotes: state.pinnedNotes.filter((n) => remains(n.path)),
      folderNotes: mapCards(state.folderNotes, (cards) => cards.filter((n) => remains(n.path))),
    }));
    get().tabsRemovePath(path);

    try {
      const deleted = invoke("delete_entry", { path });
      discards = Promise.all([discards, deleted.catch(() => {})]);
      await deleted;
      get().loadFolderNotes();
      // What was pinned in a deleted folder is no longer pinned.
      get().loadPinned();
      return null;
    } catch (e) {
      await get().loadVault();
      set({ vaultError: String(e) });
      return errorText(e);
    }
  },

  createFolder: async (path: string) => {
    try {
      await get().makeFolder(path);
    } catch (e) {
      set({ vaultError: String(e) });
      await get().loadVault();
    }
  },

  makeFolder: async (path: string) => {
    await invoke("create_folder", { path });
    await get().loadVault();
    get().loadFolderNotes();
  },

  updateNoteTags: async (tags: string[], path?: string) => {
    const { entries, noteCache } = get();
    const target = path ?? get().activeNote?.path;
    const activeNote = target ? noteCache[target] ?? (get().activeNote?.path === target ? get().activeNote : null) : null;
    if (!activeNote) return;

    // 1. Optimistic update of activeNote and cache
    const updatedNote = { ...activeNote, tags };
    set({
      activeNote: get().activeNote?.path === activeNote.path ? updatedNote : get().activeNote,
      noteCache: { ...noteCache, [activeNote.path]: updatedNote },
    });

    // 2. Optimistic update of the entries tree
    const newEntries = updateEntryInTree(entries, activeNote.path, { tags });
    set({ entries: newEntries });

    try {
      // 3. Persist to backend
      await invoke("update_tags", { path: activeNote.path, tags });
      get().refreshNoteMeta(activeNote.path);
      
      // 4. Refresh global tags list (this is usually fast and non-disruptive)
      await get().loadTags();
      
      // We skip loadVault() on success since entries are updated optimistically above.
      // This avoids the flash caused by toggling isVaultLoading.
    } catch (e) {
      set({ vaultError: String(e) });
      // On error, reload vault to ensure consistency
      await get().loadVault();
    }
  },

  moveEntry: async (fromPath: string, toPath: string, updateLinks = false) => {
    const originalEntries = get().entries;
    const newEntries = moveEntryInTree(originalEntries, fromPath, toPath);
    
    set({ entries: newEntries });
    
    try {
      await changeOpenFiles(fromPath, async () => {
        await invoke("move_entry", { fromPath, toPath });
        return toPath;
      });
    } catch (e) {
      set({ entries: originalEntries, vaultError: String(e) });
      toast.error(`Couldn't move "${fromPath.split("/").pop()}"`, { description: errorText(e) });
      return errorText(e);
    }
    await afterMove(fromPath, toPath, !updateLinks);
    return null;
  },

  tocOpen: {},

  toggleToc: (path: string) => {
    set((state: StoreState) => ({
      tocOpen: {
        ...state.tocOpen,
        [path]: !state.tocOpen[path],
      },
    }));
  },

  tocInitialized: {},

  markTocInitialized: (path: string) => {
    set((state: StoreState) => ({
      tocInitialized: {
        ...state.tocInitialized,
        [path]: true,
      },
    }));
  },

  referencesOpen: {},
  referencesWidth: 248,
  setReferencesWidth: (width: number) => {
    set({ referencesWidth: width });
  },

  toggleReferences: (path: string) => {
    set((state: StoreState) => ({
      referencesOpen: {
        ...state.referencesOpen,
        [path]: !state.referencesOpen[path],
      },
    }));
  },

  tocWidth: 280,

  setTocWidth: (width: number) => {
    set({ tocWidth: width });
  },

  noteEditMode: {},

  setNoteEditMode: (path: string, isEditMode: boolean) => {
    set((state: StoreState) => ({
      noteEditMode: {
        ...state.noteEditMode,
        [path]: isEditMode,
      },
    }));
  },

  isRawMode: {},

  toggleRawMode: (path: string) => {
    set((state: StoreState) => ({
      isRawMode: {
        ...state.isRawMode,
        [path]: !state.isRawMode[path],
      },
    }));
  },

  mermaidFullscreenOpen: false,

  setMermaidFullscreenOpen: (open: boolean) => {
    set({ mermaidFullscreenOpen: open });
  },

  linkNavigate: async (path: string) => {
    get().hideHome();
    await get().selectNote(path);
  },
  missingLink: null,
  pendingSection: null,
  showSection: (path: string, section: string | null) => set({ pendingSection: section === null ? null : { path, section } }),
  setMissingLink: (link: MissingLink | null) => set({ missingLink: link }),

  propertiesCollapsed: {},
  toggleProperties: (path: string) =>
    set((s: StoreState) => ({
      propertiesCollapsed: {
        ...s.propertiesCollapsed,
        [path]: !s.propertiesCollapsed[path],
      },
    })),
  addPropertyPath: null,
  setAddPropertyPath: (path: string | null) => set({ addPropertyPath: path }),

  refreshNoteMeta: async (path: string) => {
    try {
      const note = await invoke<NoteData>("read_note", { path });
      get().applyNoteMeta(note);
    } catch {
      // The note may have been moved or deleted; the tree refresh handles that.
    }
  },

  setProperty: async (key: string, value: PropertyValue, path?: string, mode?: "create" | "update") => {
    const target = path ?? get().activeNote?.path;
    if (!target) return;
    try {
      const note = await invoke<NoteData>("set_property", { path: target, key, value, mode });
      get().applyNoteMeta(note);
      get().loadTags();
    } catch (e) {
      set({ vaultError: String(e) });
      throw e;
    }
  },

  renameProperty: async (key: string, newKey: string, path: string) => {
    const note = await invoke<NoteData>("rename_property", { path, key, newKey });
    get().applyNoteMeta(note);
  },

  removeProperty: async (key: string, path?: string) => {
    const target = path ?? get().activeNote?.path;
    if (!target) return;
    try {
      const note = await invoke<NoteData>("remove_property", { path: target, key });
      get().applyNoteMeta(note);
      get().loadTags();
    } catch (e) {
      set({ vaultError: String(e) });
    }
  },

  setFrontmatterText: async (text: string, path?: string) => {
    const target = path ?? get().activeNote?.path;
    if (!target) return;
    const note = await invoke<NoteData>("set_frontmatter_text", { path: target, text });
    get().applyNoteMeta(note);
    get().loadTags();
  },

  applyNoteMeta: (note: NoteData) => {
    // Only frontmatter-derived fields: the body in the editor may hold unsaved edits.
    set((state: StoreState) => {
      const merge = (n: NoteData): NoteData => ({
        ...n,
        title: note.title,
        tags: note.tags,
        properties: note.properties,
        updated: note.updated,
      });
      return {
        activeNote: state.activeNote?.path === note.path ? merge(state.activeNote) : state.activeNote,
        noteCache: state.noteCache[note.path]
          ? { ...state.noteCache, [note.path]: merge(state.noteCache[note.path]) }
          : state.noteCache,
        entries: entriesWithDate(state.entries, note),
      };
    });
  },
});
