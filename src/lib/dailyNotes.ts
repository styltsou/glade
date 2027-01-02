import { compareDays, parseDayFormat, type Day, type DayFormat } from "@/lib/calendarDates";
import type { DailyNotesInfo, DailyNotesValues, VaultEntry } from "@/types";

export const DEFAULT_FORMAT = "YYYY-MM-DD";

/** The formats to pick from. Any other that works is kept while it is set, as one from Obsidian may be. */
export const DATE_FORMATS: { label: string; formats: string[] }[] = [
  { label: "Numbers", formats: [DEFAULT_FORMAT, "YYYYMMDD", "DD-MM-YYYY", "MM-DD-YYYY", "DD.MM.YYYY"] },
  { label: "With names", formats: ["YYYY-MM-DD dddd", "D MMMM YYYY", "MMMM D, YYYY"] },
  { label: "In folders", formats: ["YYYY/YYYY-MM-DD", "YYYY/MM/YYYY-MM-DD", "YYYY/MM MMMM/YYYY-MM-DD"] },
];

/** How a format names a day, or null when it can't be used. */
export const formatExample = (format: string, day: Day): string | null => usable(format)?.write(day) ?? null;

/** One root folder's setup, with every value in place. */
export interface DailySettings {
  /** Without slashes around it; "" is the root folder. */
  folder: string;
  format: string;
  /** "" is no template. */
  template: string;
}

const clean = (path: string) => path.trim().replace(/^\/+|\/+$/g, "");

/** Glade's own values first, then Obsidian's, then the defaults. */
export function dailySettings({ own, obsidian }: DailyNotesInfo): DailySettings {
  return {
    folder: clean(own.folder ?? obsidian.folder ?? ""),
    format: (own.format?.trim() || obsidian.format?.trim()) || DEFAULT_FORMAT,
    template: clean(own.template ?? obsidian.template ?? ""),
  };
}

const isSet = (values: DailyNotesValues) => Object.values(values).some((value) => value !== null);

/** Whether anyone has said where this folder's daily notes go. */
export const isSetUp = (info: DailyNotesInfo) => isSet(info.own) || isSet(info.obsidian);

/** What to fill in the first time: Obsidian's default in its own folders, and never the root of any other. */
export function suggestedSettings(info: DailyNotesInfo): DailySettings {
  return isSetUp(info) ? dailySettings(info) : { folder: info.obsidian_folder ? "" : "daily", format: DEFAULT_FORMAT, template: "" };
}

/** What to keep as Glade's own: a value left as Obsidian has it goes on following Obsidian. */
export function ownValues(info: DailyNotesInfo, picked: DailySettings): DailyNotesValues {
  const inherited = dailySettings({ ...info, own: { folder: null, format: null, template: null } });
  const keep = (key: keyof DailySettings) =>
    info.own[key] === null && info.obsidian[key] !== null && picked[key] === inherited[key] ? null : picked[key];
  return { folder: keep("folder"), format: keep("format"), template: keep("template") };
}

/** Why a folder or template can't be used, or null. Both are inside the open folder. */
export function pathError(path: string): string | null {
  const segments = clean(path).split("/");
  if (/^[A-Za-z]:|\\/.test(path) || segments.includes("..")) return "Use a path inside this folder, such as notes/daily";
  if (segments.some((s) => s.startsWith("."))) return "Hidden folders can't be used.";
  return null;
}

/** The template's file: Obsidian leaves out the extension. */
export const templatePath = (template: string) => (/\.(md|markdown|mdx)$/i.test(template) ? template : `${template}.md`);

const formats = new Map<string, ReturnType<typeof parseDayFormat>>();
function formatOf(format: string) {
  let parsed = formats.get(format);
  if (!parsed) formats.set(format, (parsed = parseDayFormat(format)));
  return parsed;
}

/** What is wrong with the format, or null. */
export function formatError(format: string): string | null {
  const parsed = formatOf(format);
  return "error" in parsed ? parsed.error : null;
}

const usable = (format: string): DayFormat | null => {
  const parsed = formatOf(format);
  return "error" in parsed ? null : parsed;
};

/** The path of a day's note, or null when the format can't be used. */
export function dailyPath({ folder, format }: DailySettings, day: Day): string | null {
  const name = usable(format)?.write(day);
  return name ? `${folder ? `${folder}/` : ""}${name}.md` : null;
}

/** The day a note is for, by its path alone; null when it isn't a daily note. */
export function dayOfPath({ folder, format }: DailySettings, path: string): Day | null {
  const prefix = folder ? `${folder}/` : "";
  if (!path.startsWith(prefix) || !path.endsWith(".md")) return null;
  return usable(format)?.read(path.slice(prefix.length, -3)) ?? null;
}

export interface DailyNote {
  path: string;
  day: Day;
}

let last: { entries: VaultEntry[]; folder: string; format: string; notes: DailyNote[] } | null = null;

/** The folder's daily notes, oldest first. Kept until the files or the settings change: menus ask often. */
export function dailyNotes(entries: VaultEntry[], settings: DailySettings): DailyNote[] {
  const { folder, format } = settings;
  if (last?.entries === entries && last.folder === folder && last.format === format) return last.notes;
  const notes: DailyNote[] = [];
  const collect = (list: VaultEntry[]) => {
    for (const entry of list) {
      if (entry.is_dir) collect(entry.children);
      else {
        const day = dayOfPath(settings, entry.path);
        if (day) notes.push({ path: entry.path, day });
      }
    }
  };
  collect(entries);
  notes.sort((a, b) => compareDays(a.day, b.day));
  last = { entries, folder, format, notes };
  return notes;
}

/** The nearest daily note before or after the one at `path`; null when there is none, or that isn't one. */
export function nearestDaily(entries: VaultEntry[], settings: DailySettings, path: string, direction: "previous" | "next"): string | null {
  const day = dayOfPath(settings, path);
  if (!day) return null;
  const notes = dailyNotes(entries, settings);
  const found = direction === "next"
    ? notes.find((note) => compareDays(note.day, day) > 0)
    : notes.filter((note) => compareDays(note.day, day) < 0).pop();
  return found?.path ?? null;
}
