import { StateCreator } from "zustand";
import type { WeekStart } from "@/lib/calendarDates";
import type { StoreState } from "../index";

/** What names a note across the app: its title (first H1) or its file name. */
export type NoteLabel = "title" | "filename";

/** The look of the app: icons, filled controls and the graph's notes softly shaded, or all of them flat. */
export type IconStyle = "rich" | "minimal";

export interface SettingsSlice {
  noteLabel: NoteLabel;
  setNoteLabel: (noteLabel: NoteLabel) => void;
  iconStyle: IconStyle;
  setIconStyle: (iconStyle: IconStyle) => void;
  /** Whether PDFs are listed. Hidden ones still open from links, pins and tabs. */
  showPdfs: boolean;
  setShowPdfs: (showPdfs: boolean) => void;
  /** The first day of a week; null follows the system's language. */
  weekStart: WeekStart | null;
  setWeekStart: (weekStart: WeekStart) => void;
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
  weekStart: null,
  setWeekStart: (weekStart) => set({ weekStart }),
  settingsOpen: false,
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
});
