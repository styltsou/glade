import { StateCreator } from "zustand";

export interface SidebarSlice {
  /** Whether it is closed right now, by the user or for lack of room. */
  sidebarCollapsed: boolean;
  /** While room is short: whether it was closed before, to go back to. Null when there is room. */
  sidebarCollapsedBefore: boolean | null;
  pinnedNotesCollapsed: boolean;
  tagsCollapsed: boolean;
  sidebarWidth: number;
  pinnedHeight: number;
  isSidebarLoaded: boolean;
  expandedFolders: string[];
  pinnedNotePaths: string[];

  loadSidebarState: () => Promise<void>;
  toggleSidebarCollapsed: () => void;
  /**
   * Room for the pages beside the open sidebar ran out, or is back. It closes once as
   * room runs out, unless `keep`; opening it after that is the user's call, and it stays.
   */
  setSidebarCramped: (cramped: boolean, keep?: boolean) => void;
  togglePinnedNotesCollapsed: () => void;
  toggleTagsCollapsed: () => void;
  toggleFolderExpanded: (path: string) => void;
  setPinnedNotePaths: (paths: string[]) => void;
  addPinnedNote: (path: string) => void;
  removePinnedNote: (path: string) => void;
  setSidebarWidth: (width: number) => void;
  setPinnedHeight: (height: number) => void;
}
import type { StoreState } from "../index";

export const createSidebarSlice: StateCreator<StoreState, [], [], SidebarSlice> = (set, get) => ({
  sidebarCollapsed: false,
  sidebarCollapsedBefore: null,
  pinnedNotesCollapsed: false,
  tagsCollapsed: true,
  sidebarWidth: 260,
  pinnedHeight: 150,
  isSidebarLoaded: true,
  expandedFolders: [],
  pinnedNotePaths: [],

  loadSidebarState: async () => {
    set({ isSidebarLoaded: true });
  },

  toggleSidebarCollapsed: () => {
    set({ sidebarCollapsed: !get().sidebarCollapsed });
  },

  setSidebarCramped: (cramped, keep = false) => {
    const { sidebarCollapsed, sidebarCollapsedBefore: before } = get();
    if (cramped === (before !== null)) return;
    if (cramped) set({ sidebarCollapsedBefore: sidebarCollapsed, sidebarCollapsed: sidebarCollapsed || !keep });
    // Opened meanwhile, it stays open: gaining room never closes it.
    else set({ sidebarCollapsedBefore: null, sidebarCollapsed: sidebarCollapsed && before === true });
  },

  togglePinnedNotesCollapsed: () => {
    set({ pinnedNotesCollapsed: !get().pinnedNotesCollapsed });
  },

  toggleTagsCollapsed: () => {
    set({ tagsCollapsed: !get().tagsCollapsed });
  },

  toggleFolderExpanded: (path: string) => {
    const current = get().expandedFolders;
    const next = current.includes(path)
      ? current.filter((p) => p !== path)
      : [...current, path];
    set({ expandedFolders: next });
  },

  setPinnedNotePaths: (paths: string[]) => {
    set({ pinnedNotePaths: paths });
  },

  addPinnedNote: (path: string) => {
    const current = get().pinnedNotePaths;
    if (!current.includes(path)) {
      set({ pinnedNotePaths: [...current, path] });
    }
  },

  removePinnedNote: (path: string) => {
    const current = get().pinnedNotePaths;
    set({ pinnedNotePaths: current.filter((p) => p !== path) });
  },

  setSidebarWidth: (width: number) => {
    set({ sidebarWidth: width });
  },

  setPinnedHeight: (height: number) => {
    set({ pinnedHeight: height });
  },
});