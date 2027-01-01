import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { DATE_KEY, noteDate } from "@/lib/calendar";
import { dayLabel, isoDay, readDate, withDay, type Day } from "@/lib/calendarDates";
import type { NoteData } from "@/types";
import type { StoreState } from "../index";
import { keepFresh } from "./noteSlice";

/** The calendar tab of the open folder (docs/specs/daily-notes-and-calendar.md). */
export interface CalendarSlice {
  /** The day the keyboard is on, and the month shown; null is today's. Kept while the folder is open. */
  calendarAt: { day: Day; month: Day } | null;
  setCalendarAt: (at: { day: Day; month: Day } | null) => void;
  /**
   * Move a note to another day, or take it off the calendar with null. `date` is what the calendar
   * shows it with: when the file says something else by now, nothing is changed.
   */
  changeNoteDate: (path: string, date: string, day: Day | null) => Promise<void>;
  /** An untitled note with that `date`, in the folder new notes go to. */
  newNoteOn: (day: Day) => Promise<void>;
}

const errorText = (e: unknown) => String(e).replace(/^(Error|Invalid path|Not found): /, "");

export const createCalendarSlice: StateCreator<StoreState, [], [], CalendarSlice> = (set, get) => {
  const target = () => get().target;
  return {
    calendarAt: null,
    setCalendarAt: (calendarAt) => set({ calendarAt }),

    changeNoteDate: async (path, date, day) => {
      const root = target();
      const next = day && withDay(date, day);
      if (next === date) return;
      try {
        const { note, undo } = await invoke<{ note: NoteData; undo: unknown }>("change_note_date", { path, expected: date, date: next });
        if (target() !== root) return;
        get().applyNoteMeta(note);
        toast(day ? `Moved to ${dayLabel(day)}` : "Removed from the calendar", {
          description: note.title,
          action: {
            label: "Undo",
            onClick: async () => {
              if (target() !== root) return;
              try {
                const back = await invoke<NoteData>("undo_note_date", { path, undo });
                if (target() === root) get().applyNoteMeta(back);
              } catch (e) {
                toast.error("Couldn't undo the change", { description: errorText(e) });
              }
            },
          },
        });
      } catch (e) {
        toast.error("Couldn't change the date", { description: errorText(e) });
        // What the calendar shows may be out of date.
        if (target() === root) void get().refreshTree();
      }
    },

    newNoteOn: async (day) => {
      const content = `---\n${DATE_KEY}: ${isoDay(day)}\n---\n`;
      const path = await get().createNote(undefined, content, "tab");
      // Left as it is, it goes again like any other empty note.
      const made = path ? get().noteCache[path] : null;
      if (path && made && readDate(noteDate(made))) keepFresh(path, content, []);
    },
  };
};
