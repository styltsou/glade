// The calendar over the real store and a pretend disk: what happens to files, folders and time around it.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { NoteData, VaultEntry } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn(), dismiss: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/linkUpdates", () => ({ offerLinkUpdates: vi.fn(async () => {}) }));

import { useStore } from "@/store";
import { discardsDone, resetNoteSession } from "@/store/slices/noteSlice";
import { CalendarView } from "./CalendarView";

vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const initial = useStore.getState();
const none = { folder: null, format: null, template: null };

interface Disk { files: Record<string, { date?: string; text?: string }>; daily: string }
/** Folders by their path, and the one the window shows. */
let disks: Record<string, Disk>;
let open: string;
let host: HTMLElement;
let root: Root;
/** Holds the trash up until it is called. */
let trash: Promise<void> | null;

const files = () => disks[open].files;
const entry = (path: string): VaultEntry => ({ id: path, name: path.split("/").pop()!.replace(".md", ""), path, is_dir: false, children: [], modified: null, created_at: null, tags: [], date: files()[path].date ?? null });
const tree = (): VaultEntry[] => {
  const folders = new Map<string, VaultEntry>();
  const top: VaultEntry[] = [];
  for (const path of Object.keys(files())) {
    const at = path.lastIndexOf("/");
    if (at < 0) { top.push(entry(path)); continue; }
    const dir = path.slice(0, at);
    if (!folders.has(dir)) folders.set(dir, { ...entry(path), id: dir, path: dir, name: dir, is_dir: true, date: null, children: [] });
    folders.get(dir)!.children.push(entry(path));
  }
  return [...folders.values(), ...top];
};
const note = (path: string): NoteData => {
  if (!files()[path]) throw `Not found: Note not found: ${path}`;
  const { date, text = "" } = files()[path];
  return {
    id: path, path, title: path.split("/").pop()!.replace(".md", ""), body: text, preview: "", tags: [], created: null, updated: null,
    properties: { status: "ok", yaml: "", entries: date ? [{ key: "date", value: date, raw: "", editable: true }] : [] },
  };
};
const move = (from: string, to: string) => {
  for (const path of Object.keys(files())) {
    if (path !== from && !path.startsWith(`${from}/`)) continue;
    files()[to + path.slice(from.length)] = files()[path];
    delete files()[path];
  }
  // The backend lets the setting follow.
  if (disks[open].daily === from) disks[open].daily = to;
  return to;
};

const show = async () => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><CalendarView root={open} /></TooltipProvider>));
};
const state = () => useStore.getState();
const cell = (key: string) => host.querySelector<HTMLElement>(`[data-day="${key}"]`)!;
/** A day as the calendar shows it: its notes, with "•" for its daily note. */
const on = (key: string) => [...(cell(key).querySelector("[data-daily]") ? ["•"] : []), ...[...cell(key).querySelectorAll("[data-note]")].map((el) => el.textContent)];
const settle = () => act(async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); });
const title = () => host.querySelector("h1")!.textContent;

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: new Date(2027, 0, 12, 10), toFake: ["Date"] });
  trash = null;
  open = "/notes";
  disks = {
    "/notes": { daily: "daily", files: { "daily/2027-01-05.md": { text: "Day" }, "daily/2027-01-06.md": { text: "Day" }, "trips/Rome.md": { date: "2027-01-08" }, "Call.md": { date: "2027-01-08T09:30" } } },
    "/work": { daily: "log", files: { "log/2027-01-07.md": { text: "Day" }, "daily/2027-01-05.md": { text: "Not daily here" }, "Review.md": { date: "2027-01-20" } } },
  };
  for (const mock of [toast, toast.error, toast.dismiss]) mock.mockReset();
  toast.mockImplementation(() => 7);
  resetNoteSession();
  invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
    switch (cmd) {
      case "list_vault": return tree();
      case "get_daily_notes": return { own: { ...none, folder: disks[open].daily }, obsidian: none, obsidian_folder: false };
      case "read_note": return note(args.path);
      case "rename_note_file": return move(args.path, [...args.path.split("/").slice(0, -1), `${args.name}.md`].join("/"));
      case "rename_folder": return move(args.path, args.newName);
      case "move_entry": return void move(args.fromPath, args.toPath);
      case "delete_entry":
        await trash;
        for (const path of Object.keys(files())) if (path === args.path || path.startsWith(`${args.path}/`)) delete files()[path];
        return;
      case "paths_exist": return args.paths.map((path: string) => path in files());
      case "create_daily_note": {
        const created = !files()[args.path];
        if (created) files()[args.path] = { text: args.content };
        return { note: note(args.path), created, folders: [] };
      }
      case "create_note": files()["untitled.md"] = { text: "" }; return note("untitled.md");
      case "write_note": files()[args.path] = { date: /date: (.*)/.exec(args.content)?.[1], text: args.content.replace(/^---[^]*?---\n/, "") }; return;
      case "discard_untouched_note": if (!files()[args.path] || files()[args.path].text) return false; delete files()[args.path]; return true;
      case "change_note_date": {
        if (files()[args.path]?.date !== args.expected) throw "Its date changed meanwhile";
        files()[args.path].date = args.date ?? undefined;
        return { note: note(args.path), undo: args.expected };
      }
      case "undo_note_date": note(args.path); files()[args.path].date = args.undo; return note(args.path);
      case "get_workspace_ui": return { expanded_folders: [], last_file: null, edit_mode: {}, scroll: {}, tabs: [], active_tab: 0, focused_pane: 0 };
      case "legacy_cleanup_pending": return false;
      default: return [];
    }
  });
  useStore.setState({ ...initial, weekStart: "monday" }, true);
  await state().applyTarget({ kind: "folder", path: open });
  await show();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  useStore.setState(initial, true);
});

describe("renamed and moved", () => {
  it("shows a note under its new name, on the same day", async () => {
    await act(async () => void (await state().renameFile("trips/Rome.md", "Lisbon")));
    await settle();
    expect(on("2027-01-08")).toEqual(["Call09:30", "Lisbon"]);
    expect(cell("2027-01-08").querySelector('[data-note="trips/Lisbon.md"]')).not.toBeNull();
    // Also when another program did it, and when it only went to another folder.
    move("trips/Lisbon.md", "trips/Oslo.md");
    await act(async () => void (await state().followExternalMove("trips/Lisbon.md", "trips/Oslo.md")));
    await act(async () => void (await state().moveEntry("trips/Oslo.md", "Oslo.md")));
    await settle();
    expect(on("2027-01-08")).toEqual(["Call09:30", "Oslo"]);
    expect(cell("2027-01-08").querySelector('[data-note="Oslo.md"]')).not.toBeNull();
  });

  it("moves a daily note to the day it is named after now, or takes it off", async () => {
    await act(async () => void (await state().renameFile("daily/2027-01-05.md", "2027-01-09")));
    await settle();
    expect([on("2027-01-05"), on("2027-01-09")]).toEqual([[], ["•"]]);
    await act(async () => void (await state().renameFile("daily/2027-01-09.md", "Ideas")));
    await act(async () => void (await state().moveEntry("daily/2027-01-06.md", "2027-01-06.md")));
    await settle();
    expect([on("2027-01-09"), on("2027-01-06")]).toEqual([[], []]);
  });

  it("follows a whole folder", async () => {
    await act(async () => void (await state().renameFolder("trips", "travel")));
    await settle();
    expect(cell("2027-01-08").querySelector('[data-note="travel/Rome.md"]')).not.toBeNull();
  });

  it("keeps the daily notes when their folder gets another name", async () => {
    await act(async () => void (await state().renameFolder("daily", "journal")));
    await settle();
    expect([on("2027-01-05"), on("2027-01-06")]).toEqual([["•"], ["•"]]);
    move("journal", "log");
    await act(async () => void (await state().followExternalMove("journal", "log")));
    await settle();
    expect(on("2027-01-05")).toEqual(["•"]);
    await act(async () => void (await state().openDaily({ year: 2027, month: 1, day: 14 })));
    expect(state().activeNote?.path).toBe("log/2027-01-14.md");
  });

  it("undoes a changed day where the note is now", async () => {
    await act(async () => void (await state().changeNoteDate("trips/Rome.md", "2027-01-08", { year: 2027, month: 1, day: 15 })));
    const undo = toast.mock.calls[0][1].action.onClick;
    await act(async () => void (await state().renameFile("trips/Rome.md", "Lisbon")));
    await act(async () => void (await state().renameFolder("trips", "travel")));
    await settle();
    expect(on("2027-01-15")).toEqual(["Lisbon"]);
    await act(async () => void (await undo()));
    expect(toast.error).not.toHaveBeenCalled();
    expect([on("2027-01-15"), on("2027-01-08")]).toEqual([[], ["Call09:30", "Lisbon"]]);
  });

  it("never takes back a note that got another name, nor a later one with its old name", async () => {
    await act(async () => void (await state().openDaily({ year: 2027, month: 1, day: 14 })));
    await act(async () => void (await state().renameFile("daily/2027-01-14.md", "Kept")));
    await settle();
    await act(async () => void (await state().leaveNote("daily/Kept.md", "")));
    expect(files()).toHaveProperty(["daily/Kept.md"]);
    // Another program makes one for that day, which is then opened and closed.
    files()["daily/2027-01-14.md"] = { text: "" };
    await act(async () => void (await state().refreshTree()));
    await act(async () => void (await state().leaveNote("daily/2027-01-14.md", "")));
    expect(files()).toHaveProperty(["daily/2027-01-14.md"]);
  });

  it("still takes back an untouched note that was only put in another folder", async () => {
    await act(async () => void (await state().newNoteOn({ year: 2027, month: 1, day: 14 })));
    await act(async () => void (await state().moveEntry("untitled.md", "trips/untitled.md")));
    await settle();
    expect(on("2027-01-14")).toEqual(["untitled"]);
    state().closeActiveTab();
    await act(async () => void (await state().leaveNote("trips/untitled.md", "")));
    expect([files()["trips/untitled.md"], on("2027-01-14")]).toEqual([undefined, []]);
  });
});

describe("deleted", () => {
  it("takes notes and folders off at once", async () => {
    await act(async () => void (await state().deleteEntry("Call.md")));
    expect(on("2027-01-08")).toEqual(["Rome"]);
    await act(async () => void (await state().deleteEntry("trips")));
    await act(async () => void (await state().deleteEntry("daily/2027-01-05.md")));
    expect([on("2027-01-08"), on("2027-01-05"), on("2027-01-06")]).toEqual([[], [], ["•"]]);
  });

  it("makes a deleted day's note again when its day is clicked, after the old one has gone", async () => {
    let trashed = () => {};
    trash = new Promise((resolve) => (trashed = resolve));
    await act(async () => void state().deleteEntry("daily/2027-01-05.md"));
    await act(async () => cell("2027-01-05").click());
    await settle();
    expect(invoke.mock.calls.some(([cmd]) => cmd === "create_daily_note")).toBe(false);
    trashed();
    await settle();
    expect(files()["daily/2027-01-05.md"]).toEqual({ text: "" });
    expect([on("2027-01-05"), state().activeNote?.path]).toEqual([["•"], "daily/2027-01-05.md"]);
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("puts an untouched note in the trash like any other, and brings it back when that fails", async () => {
    await act(async () => void (await state().openDaily({ year: 2027, month: 1, day: 14 })));
    const gone = state().deleteEntry("daily/2027-01-14.md");
    await act(async () => void (await state().leaveNote("daily/2027-01-14.md", "")));
    await act(async () => void (await gone));
    expect(invoke.mock.calls.some(([cmd]) => cmd === "discard_untouched_note")).toBe(false);
    trash = Promise.reject("Internal error: Could not move to trash");
    let failed: string | null = null;
    await act(async () => void (failed = await state().deleteEntry("daily/2027-01-05.md")));
    expect([failed, on("2027-01-05")]).toEqual(["Internal error: Could not move to trash", ["•"]]);
  });

  it("follows another program", async () => {
    delete files()["Call.md"];
    await act(async () => void (await state().refreshTree()));
    expect(on("2027-01-08")).toEqual(["Rome"]);
  });
});

describe("another folder", () => {
  const switchTo = async (path: string) => {
    act(() => root.unmount());
    host.remove();
    open = path;
    await act(async () => void (await state().applyTarget({ kind: "folder", path })));
    await show();
  };

  it("has its own notes and daily note settings", async () => {
    await switchTo("/work");
    expect([on("2027-01-05"), on("2027-01-07"), on("2027-01-08"), on("2027-01-20")]).toEqual([[], ["•"], [], ["Review"]]);
    await switchTo("/notes");
    expect([on("2027-01-05"), on("2027-01-07"), on("2027-01-20")]).toEqual([["•"], [], []]);
  });

  it("takes the offer to undo away with the folder it is for", async () => {
    await act(async () => void (await state().changeNoteDate("Call.md", "2027-01-08T09:30", null)));
    expect(toast.dismiss).not.toHaveBeenCalled();
    await switchTo("/work");
    expect(toast.dismiss).toHaveBeenCalledWith(7);
  });
});

describe("open past midnight", () => {
  const restart = async (now: Date) => {
    act(() => root.unmount());
    host.remove();
    vi.useRealTimers();
    vi.useFakeTimers({ now });
    await show();
  };
  const marked = () => host.querySelector('[aria-current="date"]')?.getAttribute("data-day");
  const button = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === name)!;

  it("goes on to the new month from today, also after Today was clicked", async () => {
    await restart(new Date(2027, 0, 31, 23, 59, 58));
    await act(async () => button("Today").click());
    await act(async () => void vi.advanceTimersByTime(3000));
    expect([marked(), title()]).toEqual(["2027-02-01", "February 2027"]);
  });

  it("stays in a month that was picked", async () => {
    await restart(new Date(2027, 0, 31, 23, 59, 58));
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Next month"]')!.click());
    await act(async () => host.querySelector<HTMLElement>('[aria-label="Next month"]')!.click());
    await act(async () => void vi.advanceTimersByTime(3000));
    expect(title()).toBe("March 2027");
  });

  it("notices the new day within a minute of waking up, without the window getting focus", async () => {
    await restart(new Date(2027, 0, 12, 22));
    // Timers stand still while the computer sleeps; only the clock has moved on.
    vi.setSystemTime(new Date(2027, 0, 13, 8));
    await act(async () => void vi.advanceTimersByTime(60_000));
    expect(marked()).toBe("2027-01-13");
  });

  it("keeps the keyboard in the grid", async () => {
    await restart(new Date(2027, 0, 31, 23, 59, 58));
    await act(async () => cell("2027-01-31").focus());
    await act(async () => void vi.advanceTimersByTime(3000));
    expect(document.activeElement).toBe(cell("2027-02-01"));
  });

  it("opens the new day's note", async () => {
    await restart(new Date(2027, 0, 12, 23, 59, 58));
    await act(async () => void vi.advanceTimersByTime(3000));
    await act(async () => void (await state().openDaily()));
    await discardsDone();
    expect(state().activeNote?.path).toBe("daily/2027-01-13.md");
  });
});
