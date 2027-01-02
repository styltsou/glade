import { StateCreator } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { dayOf, isoDay, type Day } from "@/lib/calendarDates";
import { dailyPath, dailySettings, isSetUp, nearestDaily, templatePath } from "@/lib/dailyNotes";
import { fillTemplate, STARTER } from "@/lib/noteTemplate";
import { splitExtension } from "@/lib/paths";
import * as T from "@/lib/tabs";
import type { CalendarNotes, DailyNotesInfo, DailyNotesValues, NoteData, VaultEntry } from "@/types";
import type { StoreState } from "../index";
import { discardsDone, keepFresh } from "./noteSlice";

/** Daily notes of the open folder (docs/specs/daily-notes-and-calendar.md). */
export interface DailySlice {
  /** Null until it is read, and without a folder. */
  daily: DailyNotesInfo | null;
  /** Read it again: Obsidian may have changed its part. Resolves to null when it can't be read. */
  loadDaily: () => Promise<DailyNotesInfo | null>;
  /** Rejects when they can't be saved. */
  saveDaily: (values: DailyNotesValues) => Promise<void>;
  setDailyHidden: (hidden: boolean) => Promise<void>;
  saveCalendarNotes: (values: CalendarNotes) => Promise<void>;
  /** Make a note to start a daily note template from, in the `templates` folder. Resolves to its path. */
  makeTemplate: () => Promise<string>;
  /**
   * After a rename or move: the folder and template have followed in the backend. Says so when
   * Obsidian has one of them too, which Glade doesn't change there.
   */
  followDailyMove: () => Promise<void>;
  /** The day whose note waits for settings that work, and the template that wasn't found, if that is why. */
  dailySetup: { day: Day; missingTemplate: string | null; mode?: T.OpenMode } | null;
  closeDailySetup: () => void;
  /** Days whose note is being opened, as `2027-01-05`: it is as good as there. */
  comingDays: string[];
  /** Open a day's note (today's), and make it if needed. Asks for the settings when it has to. */
  openDaily: (day?: Day, mode?: T.OpenMode) => Promise<void>;
  /** Go to the nearest daily note there is, from the one that is shown. */
  openNearestDaily: (direction: "previous" | "next") => Promise<void>;
}

const errorText = (e: unknown) => String(e).replace(/^(Error|Invalid path|Not found): /, "");

/** The template's text; "" without one. Rejects when it can't be read. */
export const readTemplate = (template: string): Promise<string> =>
  template ? invoke<string>("read_note_raw", { path: templatePath(template) }) : Promise.resolve("");

export const createDailySlice: StateCreator<StoreState, [], [], DailySlice> = (set, get) => ({
  daily: null,
  loadDaily: async () => {
    const target = get().target;
    if (target?.kind !== "folder") return null;
    try {
      const daily = await invoke<DailyNotesInfo>("get_daily_notes");
      if (get().target !== target) return null;
      set({ daily });
      return daily;
    } catch {
      return null;
    }
  },

  saveDaily: async (values) => {
    await invoke("set_daily_notes", { values });
    await get().loadDaily();
  },

  setDailyHidden: async (hidden) => {
    await invoke("set_daily_folder_hidden", { hidden });
    await get().loadDaily();
  },

  saveCalendarNotes: async (values) => {
    await invoke("set_calendar_notes", { values });
    await get().loadDaily();
  },

  makeTemplate: async () => {
    const isTemplates = (entry: VaultEntry) => entry.is_dir && entry.name.toLowerCase() === "templates";
    if (!get().entries.some(isTemplates)) await get().makeFolder("templates");
    const folder = get().entries.find(isTemplates);
    const dir = folder?.path ?? "templates";
    const taken = new Set((folder?.children ?? []).map((entry) => entry.path.toLowerCase()));
    let path = `${dir}/daily.md`;
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${dir}/daily ${n}.md`;
    get().addCreatedNote(await invoke<NoteData>("create_note_with", { path, content: STARTER }));
    return path;
  },

  followDailyMove: async () => {
    const before = get().daily;
    const now = await get().loadDaily();
    if (!before || !now) return;
    for (const key of ["folder", "template"] as const) {
      const theirs = now.obsidian[key];
      if (before.own[key] !== null || now.own[key] === null || !theirs) continue;
      toast(key === "folder" ? `Obsidian still looks for daily notes in "${theirs}"` : `Obsidian still uses "${theirs}" as the daily note template`, {
        description: `Glade now uses "${now.own[key]}". Change it in Obsidian's daily notes settings too.`,
        duration: 12_000,
      });
    }
  },

  dailySetup: null,
  closeDailySetup: () => set({ dailySetup: null }),

  comingDays: [],
  openDaily: async (day = dayOf(new Date()), mode = "active") => {
    const target = get().target;
    if (target?.kind !== "folder") return;
    // Not before it is known where it goes: that may have to be asked first.
    const known = get().daily;
    const coming = known && isSetUp(known) ? [isoDay(day)] : [];
    set((s) => ({ comingDays: [...s.comingDays, ...coming] }));
    try {
      // The same note may just have been closed, and be on its way out.
      await discardsDone();
      const info = await get().loadDaily();
      if (get().target !== target) return;
      if (!info) throw new Error("The settings for daily notes can't be read.");

      const settings = dailySettings(info);
      const path = dailyPath(settings, day);
      if (!isSetUp(info) || !path) return set({ dailySetup: { day, missingTemplate: null, mode } });

      if (get().idToPath[path]) {
        get().hideHome();
        return await get().openNote(path, mode);
      }

      const template = await readTemplate(settings.template).catch((e) => {
        if (String(e).startsWith("Not found")) return null;
        throw e;
      });
      if (get().target !== target) return;
      if (template === null) return set({ dailySetup: { day, missingTemplate: settings.template, mode } });

      const content = fillTemplate(template, { day, title: splitExtension(path).stem, now: new Date() });
      const { note, created, folders } = await invoke<{ note: NoteData; created: boolean; folders: string[] }>("create_daily_note", { path, content });
      if (get().target !== target) return;
      if (created) {
        keepFresh(path, content, folders);
        if (folders.length) await get().loadVault();
        else get().addCreatedNote(note);
        if (get().target !== target) return;
        // Ready to type in the text: its name is its title.
        set((s) => ({
          focusBodyPath: path,
          noteEditMode: { ...s.noteEditMode, [path]: true },
          isRawMode: { ...s.isRawMode, [path]: false },
        }));
      }
      set((s) => ({ noteCache: { ...s.noteCache, [path]: note } }));
      get().hideHome();
      await get().openNote(path, mode, note);
    } catch (e) {
      toast.error("Couldn't open the daily note", { description: errorText(e) });
    } finally {
      set((s) => {
        const at = s.comingDays.indexOf(coming[0]);
        return at < 0 ? {} : { comingDays: s.comingDays.filter((_, i) => i !== at) };
      });
    }
  },

  openNearestDaily: async (direction) => {
    const from = T.activeTab(get().tabsState).path;
    const info = await get().loadDaily();
    const path = info && from && nearestDaily(get().entries, dailySettings(info), from, direction);
    if (path) await get().openNote(path);
  },
});
