import { isPdfPath } from "@/lib/paths";
import { pushRecent } from "@/lib/recentFiles";
import { readNote } from "@/lib/readNote";
import { StateCreator } from "zustand";
import type { NoteData } from "@/types";
import * as T from "@/lib/tabs";
import type { StoreState } from "../index";
import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import { notesLeft } from "./noteSlice";

export interface TabsSlice {
  tabsState: T.TabsState;

  /** Open a note: in the active tab, a new tab, or in the pane to the side. */
  openNote: (path: string, mode?: T.OpenMode, partial?: Partial<NoteData>) => Promise<void>;
  /** Go back to the tabs as they were in `before`, with `path` in a new one. */
  openKept: (before: T.TabsState, path: string) => void;
  /** Make `activeNote` (and the folder overview) follow the focused pane's active tab. */
  syncFocusedNote: () => Promise<void>;
  /** Fetch an uncached note and synchronize it if its pane is focused. */
  fetchNote: (path: string) => Promise<void>;
  /** Show a folder overview in the active tab (null = the root). */
  openFolderTab: (folder: string | null) => void;
  /** Open or focus the root folder's single graph tab. */
  openGraph: () => void;
  /** The same for its calendar. */
  openCalendar: () => void;
  /** Show a folder overview in a new tab. */
  openFolderInNewTab: (folder: string | null) => void;
  /** Show a folder overview in the other pane. */
  openFolderToSide: (folder: string | null) => void;
  /** Turn the active tab into the blank "new tab" page. */
  setFocusedPathNull: () => void;
  /** Back and Forward in the focused pane's active tab. */
  goBack: () => void;
  goForward: () => void;

  /** Where a tab, note or folder being dragged would land (drives the drop highlights). */
  tabDropTarget: T.TabDrop | null;
  setTabDropTarget: (target: T.TabDrop | null) => void;
  dropTabAt: (fromGroup: number, tabId: string, target: T.TabDrop) => void;
  dropViewAt: (view: { path: string | null; folder?: string | null }, target: T.TabDrop) => void;

  newTab: () => void;
  activateTab: (group: number, id: string) => void;
  closeTab: (group: number, id: string) => void;
  closeActiveTab: () => void;
  /** Close the other tabs of a pane, or only the ones after `id`. The tab stays open and active if it was. */
  closeOtherTabs: (group: number, id: string, which: "others" | "right") => void;
  /** Recently closed tabs, newest last (capped). */
  closedTabs: T.ClosedTab[];
  setClosedTabs: (list: T.ClosedTab[]) => void;
  /** Files shown in this folder, most recent first: notes, boards and PDFs alike. */
  recentPaths: string[];
  /** Bring back the most recently closed tab that is not already open. Returns whether one came back. */
  reopenClosedTab: () => boolean;
  closePathTab: (path: string) => void;
  splitActive: () => void;
  moveTabToOtherGroup: (group: number, id: string) => void;
  /** Pin a tab (kept on its note, first in its pane), or unpin it. */
  setTabPinned: (group: number, id: string, pinned: boolean) => void;
  focusGroup: (index: number) => void;
  setTabRatio: (ratio: number) => void;
  reorderTabs: (group: number, from: number, to: number) => void;
  tabsRemovePath: (path: string) => void;
  resetTabs: (state?: T.TabsState) => void;
}

const MAX_CLOSED_TABS = 10;

export const createTabsSlice: StateCreator<StoreState, [], [], TabsSlice> = (set, get) => {
  const go = (next: T.TabsState, also: Partial<StoreState> = {}) => {
    const { unseen, ...left } = notesLeft(get(), next);
    set({ tabsState: next, ...left, ...also });
    for (const path of unseen) {
      const body = get().noteCache[path]?.body;
      if (body !== undefined) void get().leaveNote(path, body);
    }
  };
  const apply = (next: T.TabsState) => {
    go(next);
    void get().syncFocusedNote();
  };

  /** Push onto the closed-tabs stack. Like a browser, closing the same page twice leaves two entries. */
  const remember = (entry: T.ClosedTab | null) => {
    if (!entry) return;
    set({ closedTabs: [...get().closedTabs, entry].slice(-MAX_CLOSED_TABS) });
  };

  const openPage = (page: T.Page) => {
    if (get().target?.kind !== "folder") return;
    get().hideHome();
    apply(T.openPage(get().tabsState, page));
  };

  /**
   * Notes whose tabs were closed from behind another one: no editor is there to say it is done with
   * them, and one that was only made and looked at would stay.
   */
  const leaveClosed = (before: T.TabsState, closed: string[]) => {
    const shown = new Set(before.groups.map((group) => T.activeTabOf(group).path));
    for (const path of closed) {
      if (shown.has(path)) continue;
      const body = get().noteCache[path]?.body;
      if (body !== undefined) void get().leaveNote(path, body);
    }
  };

  return {
    tabsState: T.initialTabs(),
    recentPaths: [],

    openNote: async (path, mode = "active", partial) => {
      const state = get().tabsState;
      const next =
        mode === "tab" ? T.openInNewTab(state, path) : mode === "side" ? T.openToTheSide(state, path) : mode === "calendar" ? T.openFromCalendar(state, path) : T.openInActive(state, path);
      go(next, { recentPaths: pushRecent(get().recentPaths, path) });
      await get().loadNote(path, partial);
    },

    openKept: (before, path) => apply(T.openInNewTab(before, path)),

    syncFocusedNote: async () => {
      const tab = T.activeTab(get().tabsState);
      if (!tab.path) {
        // A folder overview follows its tab; the blank page has no folder.
        set({ activeNote: null, currentFolder: typeof tab.folder === "string" ? tab.folder : null });
        if (tab.folder !== undefined) void get().loadFolderNotes();
        return;
      }
      const cached = get().noteCache[tab.path];
      set({ activeNote: cached ?? null, currentFolder: null, recentPaths: pushRecent(get().recentPaths, tab.path) });
      await get().loadNote(tab.path);
    },

    fetchNote: async (path) => {
      if (isPdfPath(path)) return;
      if (get().noteCache[path]) return;
      const { target, filesVersion } = get();
      try {
        const note = await readNote(path, target ? `${target.kind}:${target.path}` : "", filesVersion);
        if (get().target !== target || get().filesVersion !== filesVersion) return;
        set((s: StoreState) => ({
          noteCache: { ...s.noteCache, [path]: note },
          noteLoadErrors: { ...s.noteLoadErrors, [path]: "" },
          ...(T.focusedPath(s.tabsState) === path ? { activeNote: note, currentFolder: null } : {}),
        }));
      } catch (error) {
        if (get().target === target && get().filesVersion === filesVersion)
          set((s: StoreState) => ({ noteLoadErrors: { ...s.noteLoadErrors, [path]: String(error) } }));
      }
    },

    openFolderTab: (folder) => {
      go(T.openFolder(get().tabsState, folder), { activeNote: null, currentFolder: folder });
      void get().loadFolderNotes();
    },

    openFolderInNewTab: (folder) => apply(T.openFolderInNewTab(get().tabsState, folder)),
    openFolderToSide: (folder) => apply(T.openFolderToTheSide(get().tabsState, folder)),

    openGraph: () => openPage("graph"),
    openCalendar: () => openPage("calendar"),

    setFocusedPathNull: () => {
      go(T.openInActive(get().tabsState, null), { activeNote: null });
    },

    goBack: () => {
      const next = T.goInHistory(get().tabsState, "back");
      if (next !== get().tabsState) apply(next);
    },
    goForward: () => {
      const next = T.goInHistory(get().tabsState, "forward");
      if (next !== get().tabsState) apply(next);
    },

    tabDropTarget: null,
    setTabDropTarget: (target) => set({ tabDropTarget: target }),
    dropTabAt: (fromGroup, tabId, target) => apply(T.dropTab(get().tabsState, fromGroup, tabId, target)),
    dropViewAt: (view, target) => apply(T.dropView(get().tabsState, view, target)),

    newTab: () => {
      go(T.newTab(get().tabsState), { activeNote: null, currentFolder: null });
      // A window showing one loose file has no folder overview to offer: a new
      // tab starts a note beside that file.
      if (get().target?.kind === "file") void get().createNote();
    },
    activateTab: (group, id) => apply(T.activateTab(get().tabsState, group, id)),
    closedTabs: [],
    setClosedTabs: (list) => set({ closedTabs: list.slice(-MAX_CLOSED_TABS) }),
    closeTab: (group, id) => {
      const state = get().tabsState;
      const closed = T.closedEntry(state, group, id);
      remember(closed);
      apply(T.closeTab(state, group, id));
      if (closed?.path) leaveClosed(state, [closed.path]);
    },
    closeActiveTab: () => {
      const s = get().tabsState;
      const id = T.focusedGroup(s).activeId;
      remember(T.closedEntry(s, s.focused, id));
      apply(T.closeTab(s, s.focused, id));
    },
    closeOtherTabs: (group, id, which) => {
      const state = get().tabsState;
      const { state: next, closedIds } = T.closeTabsAround(state, group, id, which);
      if (closedIds.length === 0) return;
      // Left to right, so reopening brings back the right-most one first.
      closedIds.forEach((closed) => remember(T.closedEntry(state, group, closed)));
      apply(next);
      leaveClosed(state, state.groups[group].tabs.flatMap((tab) => (closedIds.includes(tab.id) && tab.path ? [tab.path] : [])));
    },
    reopenClosedTab: () => {
      // Check against the files on disk every time: something may have been removed since it was closed.
      const { idToPath, entries } = get();
      const stack = T.pruneClosed(
        get().closedTabs,
        (p) => !!idToPath[p],
        (f) => !!findEntryByPath(entries, f)?.is_dir,
      );
      const state = get().tabsState;
      while (stack.length) {
        const entry = stack.pop()!;
        if (T.isOpenElsewhere(state, entry)) continue;
        set({ closedTabs: stack });
        apply(T.reopenTab(state, entry));
        return true;
      }
      set({ closedTabs: [] });
      return false;
    },
    closePathTab: (path) => apply(T.closePathTab(get().tabsState, path)),
    splitActive: () => apply(T.splitActive(get().tabsState)),
    moveTabToOtherGroup: (group, id) => apply(T.moveTabToOtherGroup(get().tabsState, group, id)),
    setTabPinned: (group, id, pinned) => set({ tabsState: T.setPinned(get().tabsState, group, id, pinned) }),
    focusGroup: (index) => {
      const next = T.focusGroup(get().tabsState, index);
      if (next !== get().tabsState) apply(next);
    },
    setTabRatio: (ratio) => set({ tabsState: T.setRatio(get().tabsState, ratio) }),
    reorderTabs: (group, from, to) => set({ tabsState: T.reorder(get().tabsState, group, from, to) }),

    tabsRemovePath: (path) => {
      // A deleted note can't come back, so drop it from the closed stack too.
      set({ closedTabs: T.removeClosed(get().closedTabs, path) });
      apply(T.removePath(get().tabsState, path));
    },

    resetTabs: (state) => set({ tabsState: state ?? T.initialTabs(), activeNote: null, closedTabs: [] }),
  };
};
