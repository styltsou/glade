import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import type { NoteCard } from "@/types";
import * as T from "@/lib/tabs";

export interface HomeSlice {
  pinnedNotes: NoteCard[];
  /** Whether this folder's pins were read, so that having none is known and not just early. */
  isPinnedLoaded: boolean;
  /** Cards of the folder overviews on screen, by folder ("" = the root). A folder not read yet has no entry. */
  folderNotes: Record<string, NoteCard[]>;
  /** The folder shown in the focused pane, for commands. A folder overview shows its own tab's folder instead. */
  currentFolder: string | null;

  loadPinned: () => Promise<void>;
  /** Read the cards of every folder overview on screen. */
  loadFolderNotes: () => Promise<void>;
  loadAll: () => Promise<void>;
  pinNote: (path: string) => Promise<void>;
  unpinNote: (path: string) => Promise<void>;
  onNoteOpened: (note: NoteCard) => void;
  setCurrentFolder: (path: string | null) => void;
  navigateToFolder: (path: string | null) => void;
}

import type { StoreState } from "../index";

/** Change the cards of every folder overview on screen. */
export function mapCards(folderNotes: Record<string, NoteCard[]>, change: (cards: NoteCard[]) => NoteCard[]): Record<string, NoteCard[]> {
  return Object.fromEntries(Object.entries(folderNotes).map(([folder, cards]) => [folder, change(cards)]));
}

export const createHomeSlice: StateCreator<StoreState, [], [], HomeSlice> = (set, get) => ({
  pinnedNotes: [],
  isPinnedLoaded: false,
  folderNotes: {},
  currentFolder: null,

  loadPinned: async () => {
    const { target, filesVersion } = get();
    try {
      const pinnedNotes = await invoke<NoteCard[]>("get_pinned_notes");
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      set({ pinnedNotes, isPinnedLoaded: true });
      
      // Sync pinnedNotePaths with actual pinned notes from disk
      const pinnedPaths = pinnedNotes.map((n: NoteCard) => n.path);
      get().setPinnedNotePaths?.(pinnedPaths);
    } catch (e) {
      console.error("Failed to load pinned notes:", e);
    }
  },

  loadFolderNotes: async () => {
    const { target, filesVersion } = get();
    await Promise.all(T.shownFolders(get().tabsState).map(async (folder) => {
      let cards: NoteCard[] | null = null;
      try {
        cards = await invoke<NoteCard[]>("get_notes_in_folder", { folder });
      } catch (e) {
        console.error("Failed to load folder notes:", e);
      }
      if (get().target !== target || get().filesVersion !== filesVersion) return;
      set((s) => {
        const read = { ...s.folderNotes, [folder ?? ""]: cards ?? s.folderNotes[folder ?? ""] ?? [] };
        // Folders no longer on screen are read again when they come back.
        const shown = T.shownFolders(s.tabsState).map((f) => f ?? "");
        return { folderNotes: Object.fromEntries(Object.entries(read).filter(([path]) => shown.includes(path))) };
      });
    }));
  },

  loadAll: async () => {
    await Promise.all([get().loadPinned(), get().loadFolderNotes()]);
  },

  onNoteOpened: (_note: NoteCard) => {
    // We no longer manage local recents list, 
    // but we might want to refresh current folder if needed.
    // For now, doing nothing is fine as we refresh on view enter.
  },

  pinNote: async (path: string) => {
    const previousPinned = get().pinnedNotes;

    const noteToPin = Object.values(get().folderNotes).flat().find((n: NoteCard) => n.path === path);
    if (noteToPin) {
      set({
        pinnedNotes: [...previousPinned, { ...noteToPin, pinned: true }],
        folderNotes: mapCards(get().folderNotes, (cards) => cards.map((n) => (n.path === path ? { ...n, pinned: true } : n))),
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
        folderNotes: mapCards(get().folderNotes, (cards) => cards.map((n) => (n.path === path ? { ...n, pinned: false } : n))),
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
