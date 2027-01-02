import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import { DATE_KEY, noteDate } from "@/lib/calendar";
import { dayLabel, dayOf, isoDay, readDate, sameDay, sameMonth, withDay, type Day } from "@/lib/calendarDates";
import { relocatePath } from "@/lib/fileChanges";
import { onNoteMove } from "@/lib/noteMoves";
import type { NoteData } from "@/types";
import type { OpenMode } from "@/lib/tabs";
import type { StoreState } from "../index";
import { keepFresh } from "./noteSlice";

/** The calendar tab of the open folder (docs/specs/daily-notes-and-calendar.md). */
export interface CalendarSlice {
  /** The day the keyboard is on, and the month shown; null is today's, whatever day that is by then. Kept while the folder is open. */
  calendarAt: { day: Day; month: Day } | null;
  setCalendarAt: (at: { day: Day; month: Day } | null) => void;
  /**
   * Move a note to another day, or take it off the calendar with null. `date` is what the calendar
   * shows it with: when the file says something else by now, nothing is changed.
   */
  changeNoteDate: (path: string, date: string, day: Day | null) => Promise<void>;
  /** An untitled note with that `date`, in `folder`, or the one that is set for them. Asks for it first when that is set. */
  newNoteOn: (day: Day, mode?: OpenMode, folder?: string) => Promise<void>;
  /** The day a new note waits for a folder on. */
  noteOnAsking: { day: Day; mode?: OpenMode } | null;
  closeNoteOnAsking: () => void;
}

const errorText = (e: unknown) => String(e).replace(/^(Error|Invalid path|Not found): /, "");

/** The changes that can still be undone: where each note is now, and the notice that offers it. */
const undoable = new Set<{ path: string; notice?: string | number }>();
onNoteMove(({ from, to }) => {
  for (const change of undoable) change.path = relocatePath(change.path, from, to);
});

/** The window goes to another folder, where undoing them would have no effect. */
export function forgetDateChanges(): void {
  for (const { notice } of undoable) if (notice !== undefined) toast.dismiss(notice);
  undoable.clear();
}

export const createCalendarSlice: StateCreator<StoreState, [], [], CalendarSlice> = (set, get) => {
  const target = () => get().target;
  return {
    calendarAt: null,
    setCalendarAt: (at) => {
      const today = dayOf(new Date());
      set({ calendarAt: at && sameDay(at.day, today) && sameMonth(at.month, today) ? null : at });
    },

    changeNoteDate: async (path, date, day) => {
      const root = target();
      const next = day && withDay(date, day);
      if (next === date) return;
      try {
        const { note, undo } = await invoke<{ note: NoteData; undo: unknown }>("change_note_date", { path, expected: date, date: next });
        if (target() !== root) return;
        get().applyNoteMeta(note);
        const change: { path: string; notice?: string | number } = { path };
        undoable.add(change);
        const done = () => void undoable.delete(change);
        change.notice = toast(day ? `Moved to ${dayLabel(day)}` : "Removed from the calendar", {
          description: note.title,
          onDismiss: done,
          onAutoClose: done,
          action: {
            label: "Undo",
            onClick: async () => {
              done();
              if (target() !== root) return;
              try {
                const back = await invoke<NoteData>("undo_note_date", { path: change.path, undo });
                if (target() === root) get().applyNoteMeta(back);
              } catch (e) {
                toast.error("Couldn't undo the change", { description: errorText(e) });
              }
            },
          },
        });
      } catch (e) {
        toast.error("Couldn't change the date", { description: errorText(e) });
        // What the calendar shows is out of date, and so may be the list it is from.
        if (target() === root) void get().refreshTree(true);
      }
    },

    noteOnAsking: null,
    closeNoteOnAsking: () => set({ noteOnAsking: null }),

    newNoteOn: async (day, mode = "calendar", picked) => {
      const was = target();
      const place = (get().daily ?? (await get().loadDaily()))?.calendar;
      if (target() !== was) return;
      if (picked === undefined && place?.ask) return set({ noteOnAsking: { day, mode } });
      const folder = (picked ?? place?.folder) || undefined;
      try {
        // It may have been deleted since it was set.
        if (folder && !findEntryByPath(get().entries, folder)) await get().makeFolder(folder);
      } catch (e) {
        return void toast.error("Couldn't create the note", { description: errorText(e) });
      }
      if (target() !== was) return;
      const content = `---\n${DATE_KEY}: ${isoDay(day)}\n---\n`;
      const path = await get().createNote(folder, content, mode);
      // Left as it is, it goes again like any other empty note.
      const made = path ? get().noteCache[path] : null;
      if (path && made && readDate(noteDate(made))) keepFresh(path, content, []);
    },
  };
};
