import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { NoteCard } from "@/types";

export interface HomeSlice {
  pinnedNotes: NoteCard[];
  folderNotes: NoteCard[];
  isHomeLoading: boolean;
  isFolderNotesLoading: boolean;
  currentFolder: string | null;

  loadPinned: () => Promise<void>;
  loadFolderNotes: (path?: string | null) => Promise<void>;
  loadAll: () => Promise<void>;
  pinNote: (path: string) => Promise<void>;
  unpinNote: (path: string) => Promise<void>;
  onNoteOpened: (note: NoteCard) => void;
  setCurrentFolder: (path: string | null) => void;
  navigateToFolder: (path: string | null) => void;
}

import type { StoreState } from "../index";

export const createHomeSlice: StateCreator<StoreState, [], [], HomeSlice> = (set, get) => ({
  pinnedNotes: [],
  folderNotes: [],
  isHomeLoading: false,
  isFolderNotesLoading: false,
  currentFolder: null,

  loadPinned: async () => {
    const { target, filesVersion } = get();
    try {
      const pinnedNotes = await invoke<NoteCard[]>("get_pinned_notes");
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      set({ pinnedNotes });
      
      // Sync pinnedNotePaths with actual pinned notes from disk
      const pinnedPaths = pinnedNotes.map((n: NoteCard) => n.path);
      get().setPinnedNotePaths?.(pinnedPaths);
    } catch (e) {
      console.error("Failed to load pinned notes:", e);
    }
  },

  loadFolderNotes: async (path) => {
    const { target, filesVersion, currentFolder } = get();
    try {
      const folderPath = path === undefined ? get().currentFolder : path;
      if (get().folderNotes.length === 0) set({ isFolderNotesLoading: true });
      const folderNotes = await invoke<NoteCard[]>("get_notes_in_folder", { 
        folder: folderPath || null 
      });
      if (get().target !== target || get().filesVersion !== filesVersion || get().currentFolder !== currentFolder) return;
      set({ folderNotes, isFolderNotesLoading: false });
    } catch (e) {
      if (get().target !== target || get().filesVersion !== filesVersion || get().currentFolder !== currentFolder) return;
      console.error("Failed to load folder notes:", e);
      set({ isFolderNotesLoading: false });
    }
  },

  loadAll: async () => {
    const { folderNotes, pinnedNotes } = get();
    const hasData = pinnedNotes.length > 0 || folderNotes.length > 0;

    if (!hasData) {
      set({ isHomeLoading: true });
    }

    try {
      await Promise.all([get().loadPinned(), get().loadFolderNotes()]);
    } finally {
      set({ isHomeLoading: false });
    }
  },

  onNoteOpened: (_note: NoteCard) => {
    // We no longer manage local recents list, 
    // but we might want to refresh current folder if needed.
    // For now, doing nothing is fine as we refresh on view enter.
  },

  pinNote: async (path: string) => {
    const previousPinned = get().pinnedNotes;

    const noteToPin = get().folderNotes.find((n: NoteCard) => n.path === path);
    if (noteToPin) {
      set({
        pinnedNotes: [...previousPinned, { ...noteToPin, pinned: true }],
        folderNotes: get().folderNotes.map((n: NoteCard) => 
          n.path === path ? { ...n, pinned: true } : n
        ),
      });
    }

    try {
      await invoke("pin_note", { path });
      get().loadPinned();
      get().loadFolderNotes();
      get().addPinnedNote?.(path);
    } catch (e) {
      console.error("Failed to pin note:", e);
      set({ pinnedNotes: previousPinned });
    }
  },

  unpinNote: async (path: string) => {
    const previousPinned = get().pinnedNotes;

    const noteToUnpin = previousPinned.find((n: NoteCard) => n.path === path);
    if (noteToUnpin) {
      set({
        pinnedNotes: previousPinned.filter((n: NoteCard) => n.path !== path),
        folderNotes: get().folderNotes.map((n: NoteCard) => 
          n.path === path ? { ...n, pinned: false } : n
        ),
      });
    }

    try {
      await invoke("unpin_note", { path });
      get().loadPinned();
      get().loadFolderNotes();
      get().removePinnedNote?.(path);
    } catch (e) {
      console.error("Failed to unpin note:", e);
      set({ pinnedNotes: previousPinned });
    }
  },

  // Folder navigation always goes through the active tab, so the tab keeps
  // showing that folder when it is refocused and is labelled with its name.
  setCurrentFolder: (path: string | null) => {
    get().openFolderTab(path);
  },

  navigateToFolder: (path: string | null) => {
    get().openFolderTab(path);
  },
});
