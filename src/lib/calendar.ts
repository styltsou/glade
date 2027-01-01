import { isoDay, readDate } from "@/lib/calendarDates";
import { dayOfPath, type DailySettings } from "@/lib/dailyNotes";
import { noteLabel } from "@/lib/noteLabel";
import type { NoteLabel } from "@/store/slices/settingsSlice";
import type { NoteData, VaultEntry } from "@/types";

/** The property that puts a note on the calendar. */
export const DATE_KEY = "date";

export interface DatedNote {
  path: string;
  label: string;
  /** The whole property, as it is in the file. */
  date: string;
  /** `HH:mm`, or null. */
  time: string | null;
}

export interface CalendarDay {
  /** The path of its daily note, or null. */
  daily: string | null;
  notes: DatedNote[];
}

/** A note's `date` as its entry in the file tree has it, or null. */
export function noteDate(note: Pick<NoteData, "properties">): string | null {
  const value = note.properties?.entries.find((entry) => entry.key === DATE_KEY)?.value;
  return typeof value === "string" && value ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : null;
}

const order = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/**
 * The days that have something, by their date (`2027-01-05`). A daily note's day is its name, so a
 * `date` in it, as from a template, doesn't show it again. `daily` is null where none are set up.
 */
export function calendarDays(entries: VaultEntry[], daily: DailySettings | null, naming: NoteLabel): Map<string, CalendarDay> {
  const days = new Map<string, CalendarDay>();
  const on = (key: string) => {
    let day = days.get(key);
    if (!day) days.set(key, (day = { daily: null, notes: [] }));
    return day;
  };
  const collect = (list: VaultEntry[]) => {
    for (const entry of list) {
      if (entry.is_dir) {
        collect(entry.children);
        continue;
      }
      const own = daily && dayOfPath(daily, entry.path);
      if (own) {
        on(isoDay(own)).daily = entry.path;
        continue;
      }
      const date = entry.date ? readDate(entry.date) : null;
      if (date) on(isoDay(date.day)).notes.push({ path: entry.path, label: noteLabel(naming, entry.path, entry.name), date: entry.date!, time: date.time });
    }
  };
  collect(entries);
  for (const { notes } of days.values()) {
    notes.sort((a, b) =>
      a.time && b.time ? a.time.localeCompare(b.time) || order.compare(a.label, b.label) : a.time ? -1 : b.time ? 1 : order.compare(a.label, b.label) || (a.path < b.path ? -1 : 1));
  }
  return days;
}
