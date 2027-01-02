import { beforeEach, expect, it, vi } from "vitest";
import * as T from "@/lib/tabs";
import type { NoteData, VaultEntry } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { useStore } from "@/store";
import { discardsDone, resetNoteSession } from "./noteSlice";

const initial = useStore.getState();
/** The dates of the files on the pretend disk. */
let dates: Record<string, string | null>;
let gone: string[];

const note = (path: string): NoteData => ({
  id: path, path, title: path.replace(".md", ""), body: "", preview: "", tags: [], created: null, updated: null,
  properties: { status: "ok", yaml: "", entries: dates[path] ? [{ key: "date", value: dates[path], raw: "", editable: true }] : [] },
});
const entry = (path: string): VaultEntry => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [], date: dates[path] });
const day = (d: number) => ({ year: 2027, month: 1, day: d });
const shown = (path: string) => useStore.getState().entries.find((e) => e.path === path)?.date;

beforeEach(() => {
  dates = { "trip.md": "2027-01-05T10:30" };
  gone = [];
  resetNoteSession();
  toast.mockReset();
  toast.error.mockReset();
  useStore.setState({ ...initial, target: { kind: "folder", path: "/notes" }, isVaultLoaded: true, entries: [entry("trip.md")] }, true);
  invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
    switch (cmd) {
      case "list_vault": return Object.keys(dates).map(entry);
      case "read_note": return note(args.path);
      case "change_note_date": {
        if (dates[args.path] !== args.expected) throw "Its date changed meanwhile";
        const before = dates[args.path];
        dates[args.path] = args.date;
        return { note: note(args.path), undo: { before, after: args.date } };
      }
      case "undo_note_date": dates[args.path] = args.undo.before; return note(args.path);
      case "create_note": dates["untitled.md"] = null; return note("untitled.md");
      case "write_note": dates[args.path] = /date: (.*)/.exec(args.content)?.[1] ?? null; return note(args.path);
      case "discard_untouched_note": gone.push(args.path); return true;
      default: return [];
    }
  });
});

it("moves a note to another day with its time, and back", async () => {
  await useStore.getState().changeNoteDate("trip.md", "2027-01-05T10:30", day(9));
  expect([dates["trip.md"], shown("trip.md")]).toEqual(["2027-01-09T10:30", "2027-01-09T10:30"]);
  const [message, options] = toast.mock.calls[0];
  expect([message, options.description, options.action.label]).toEqual(["Moved to January 9, 2027", "trip", "Undo"]);
  await options.action.onClick();
  expect([dates["trip.md"], shown("trip.md")]).toEqual(["2027-01-05T10:30", "2027-01-05T10:30"]);
});

it("takes a note off the calendar, and back", async () => {
  await useStore.getState().changeNoteDate("trip.md", "2027-01-05T10:30", null);
  expect([dates["trip.md"], shown("trip.md")]).toEqual([null, null]);
  expect(toast.mock.calls[0][0]).toBe("Removed from the calendar");
  await toast.mock.calls[0][1].action.onClick();
  expect(shown("trip.md")).toBe("2027-01-05T10:30");
});

it("writes nothing for the same day, or over a date that changed meanwhile", async () => {
  await useStore.getState().changeNoteDate("trip.md", "2027-01-05T10:30", day(5));
  expect(invoke).not.toHaveBeenCalled();
  dates["trip.md"] = "2027-02-01";
  await useStore.getState().changeNoteDate("trip.md", "2027-01-05T10:30", day(9));
  expect(dates["trip.md"]).toBe("2027-02-01");
  expect(toast.error).toHaveBeenCalledWith("Couldn't change the date", { description: "Its date changed meanwhile" });
  // And the calendar shows what the file says.
  await vi.waitFor(() => expect(shown("trip.md")).toBe("2027-02-01"));
});

it("doesn't undo in a folder opened since", async () => {
  await useStore.getState().changeNoteDate("trip.md", "2027-01-05T10:30", day(9));
  useStore.setState({ target: { kind: "folder", path: "/other" } });
  await toast.mock.calls[0][1].action.onClick();
  expect(dates["trip.md"]).toBe("2027-01-09T10:30");
});

it("makes a note on a day in a new tab, and drops it if nothing was written", async () => {
  useStore.getState().openCalendar();
  await useStore.getState().newNoteOn(day(7), "tab");
  const tabs = () => useStore.getState().tabsState.groups[0].tabs.map((tab) => T.pageOf(tab) ?? tab.path);
  expect(tabs()).toContain("calendar");
  expect(T.activeTab(useStore.getState().tabsState).path).toBe("untitled.md");
  expect(shown("untitled.md")).toBe("2027-01-07");
  // Closed from behind another tab, where no editor is there to say so.
  const id = T.activeTab(useStore.getState().tabsState).id;
  useStore.getState().openCalendar();
  useStore.getState().closeTab(0, id);
  await discardsDone();
  await vi.waitFor(() => expect(gone).toEqual(["untitled.md"]));
  expect(tabs()).not.toContain("untitled.md");
});

it("follows a date changed in Properties and in raw mode", async () => {
  invoke.mockImplementation(async (cmd: string, args: any) => {
    if (cmd === "set_property") dates[args.path] = args.value.value ?? args.value;
    if (cmd === "write_note") dates[args.path] = /date: (.*)/.exec(args.content)?.[1] ?? null;
    return cmd === "read_note" || cmd === "set_property" || cmd === "write_note" ? note(args.path) : [];
  });
  await useStore.getState().setProperty("date", { kind: "scalar", value: "2027-03-01" }, "trip.md", "update");
  expect(shown("trip.md")).toBe("2027-03-01");
  await useStore.getState().saveNote("trip.md", "---\ndate: 2027-04-01\n---\n");
  expect(shown("trip.md")).toBe("2027-04-01");
  await useStore.getState().saveNote("trip.md", "No date");
  expect(shown("trip.md")).toBeNull();
});

it("starts at today in another folder", async () => {
  useStore.getState().setCalendarAt({ day: day(5), month: day(5) });
  await useStore.getState().applyTarget({ kind: "folder", path: "/other" });
  expect(useStore.getState().calendarAt).toBeNull();
});
