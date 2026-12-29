import { StateCreator } from "zustand";
import type { StoreState } from "../index";

/** What names a note across the app: its title (first H1) or its file name. */
export type NoteLabel = "title" | "filename";

/** How files and folders are drawn: shaded and in the theme's colour, or as outlines. */
export type IconStyle = "rich" | "minimal";

export interface SettingsSlice {
  noteLabel: NoteLabel;
  setNoteLabel: (noteLabel: NoteLabel) => void;
  iconStyle: IconStyle;
  setIconStyle: (iconStyle: IconStyle) => void;
  /** Whether PDFs are listed. Hidden ones still open from links, pins and tabs. */
  showPdfs: boolean;
  setShowPdfs: (showPdfs: boolean) => void;
  settingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
}

export const createSettingsSlice: StateCreator<StoreState, [], [], SettingsSlice> = (set) => ({
  noteLabel: "title",
  setNoteLabel: (noteLabel) => set({ noteLabel }),
  iconStyle: "rich",
  setIconStyle: (iconStyle) => set({ iconStyle }),
  showPdfs: true,
  setShowPdfs: (showPdfs) => set({ showPdfs }),
  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
});
