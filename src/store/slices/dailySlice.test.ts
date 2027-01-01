import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as T from "@/lib/tabs";
import type { DailyNotesInfo, VaultEntry } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
const toastError = vi.hoisted(() => vi.fn());
const toast = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(toast, { error: toastError }) }));

import { useStore } from "@/store";
import { resetNoteSession } from "./noteSlice";

const initial = useStore.getState();
const none = { folder: null, format: null, template: null };
/** The files on the pretend disk. */
let files: Record<string, string>;
let info: DailyNotesInfo;

const note = (path: string) => ({ id: path, path, title: path, body: files[path] ?? "", preview: "", tags: [], created: null, updated: null });
const entry = (path: string): VaultEntry => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [] });
const calls = (name: string) => invoke.mock.calls.filter(([cmd]) => cmd === name).map(([, args]) => args);
const shown = () => T.activeTab(useStore.getState().tabsState).path;
const open = (day = 5) => useStore.getState().openDaily({ year: 2027, month: 1, day });

beforeEach(async () => {
  files = {};
  info = { own: { ...none, folder: "" }, obsidian: none, obsidian_folder: false };
  resetNoteSession();
  toastError.mockReset();
  useStore.setState({ ...initial, target: { kind: "folder", path: "/notes" }, isVaultLoaded: true }, true);
  invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
    switch (cmd) {
      case "get_daily_notes": return info;
      case "set_daily_notes": info = { ...info, own: args.values }; return;
      case "list_vault": return Object.keys(files).map(entry);
      case "read_note": return note(args.path);
      case "read_note_raw":
        if (!(args.path in files)) throw `Not found: Note not found: ${args.path}`;
        return files[args.path];
      case "create_daily_note": {
        const created = !(args.path in files);
        if (created) files[args.path] = args.content;
        const folder = args.path.includes("/") ? args.path.slice(0, args.path.lastIndexOf("/")) : null;
        const isNew = created && folder && !Object.keys(files).some((f) => f !== args.path && f.startsWith(`${folder}/`));
        return { note: note(args.path), created, folders: isNew ? [folder] : [] };
      }
      case "discard_untouched_note": {
        if (files[args.path] !== args.content) return false;
        delete files[args.path];
        return true;
      }
      default: return [];
    }
  });
});
afterEach(() => vi.useRealTimers());

describe("opening a day's note", () => {
  it("makes today's, by the local clock, ready to type in its text", async () => {
    vi.useFakeTimers({ now: new Date(2027, 0, 5, 23, 30) });
    await useStore.getState().openDaily();
    const s = useStore.getState();
    expect(shown()).toBe("2027-01-05.md");
    expect(s.focusBodyPath).toBe("2027-01-05.md");
    expect(s.focusTitlePath).toBeNull();
    expect(s.noteEditMode["2027-01-05.md"]).toBe(true);
    expect(s.idToPath["2027-01-05.md"]).toBe("2027-01-05.md");
  });

  it("opens the one that is there as it is", async () => {
    files["2027-01-05.md"] = "mine";
    await useStore.getState().loadVault();
    await open();
    expect(shown()).toBe("2027-01-05.md");
    expect(calls("create_daily_note")).toEqual([]);
    expect(useStore.getState().noteEditMode["2027-01-05.md"]).toBeUndefined();
  });

  it("opens one that another program has just made, and never takes it back", async () => {
    files["2027-01-05.md"] = "";
    await open();
    expect(shown()).toBe("2027-01-05.md");
    expect(useStore.getState().focusBodyPath).toBeNull();
    useStore.getState().closeActiveTab();
    await useStore.getState().leaveNote("2027-01-05.md", "");
    expect(files).toHaveProperty(["2027-01-05.md"]);
  });

  it("fills in the template for that day", async () => {
    files["templates/day.md"] = "---\ntags: [day]\n---\n# {{date:dddd}}\n\n{{title}}";
    info.own = { folder: "journal", format: "YYYY/YYYY-MM-DD", template: "templates/day" };
    await open(3);
    expect(files["journal/2027/2027-01-03.md"]).toBe("---\ntags: [day]\n---\n# Sunday\n\n2027-01-03");
    // Its folder is new, so the tree is read again.
    expect(calls("list_vault")).toHaveLength(1);
  });

  it("does nothing in a window with one file", async () => {
    useStore.setState({ target: { kind: "file", path: "/notes/a.md" } });
    await open();
    expect(invoke).not.toHaveBeenCalled();
  });

  it("says so when it fails", async () => {
    const base = invoke.getMockImplementation()!;
    invoke.mockImplementation(async (cmd: string, args: any) => {
      if (cmd === "create_daily_note") throw "Invalid path: A file name can't contain :";
      return base(cmd, args);
    });
    await open();
    expect(toastError).toHaveBeenCalledWith("Couldn't open the daily note", { description: "A file name can't contain :" });
    expect(shown()).toBeNull();
  });
});

describe("asking where they go", () => {
  const setup = () => useStore.getState().dailySetup;

  it("asks the first time, and makes nothing until it is answered", async () => {
    info.own = none;
    await open();
    expect(setup()).toEqual({ day: { year: 2027, month: 1, day: 5 }, missingTemplate: null, mode: "active" });
    expect(calls("create_daily_note")).toEqual([]);
  });

  it("doesn't ask in a folder that Obsidian is set up for", async () => {
    info = { own: none, obsidian: { folder: "journal", format: null, template: null }, obsidian_folder: true };
    await open();
    expect(setup()).toBeNull();
    expect(shown()).toBe("journal/2027-01-05.md");
  });

  it("asks for another format when Obsidian's can't be used", async () => {
    info = { own: none, obsidian: { folder: null, format: "gggg-[W]ww", template: null }, obsidian_folder: true };
    await open();
    expect(setup()).not.toBeNull();
    expect(files).toEqual({});
  });

  it("asks when the template is gone, but not for a note that exists", async () => {
    info.own = { folder: "", format: null, template: "gone" };
    await open();
    expect(setup()?.missingTemplate).toBe("gone");
    expect(files).toEqual({});
    useStore.getState().closeDailySetup();
    files["2027-01-05.md"] = "mine";
    await useStore.getState().loadVault();
    await open();
    expect(setup()).toBeNull();
    expect(shown()).toBe("2027-01-05.md");
  });
});

describe("leaving one", () => {
  const leave = (path: string, content: string) => {
    useStore.getState().closeActiveTab();
    return useStore.getState().leaveNote(path, content);
  };

  it("removes one that was only looked at, also when it came from a template", async () => {
    files["day.md"] = "# {{title}}\n";
    info.own = { folder: "daily", format: null, template: "day" };
    await open();
    await leave("daily/2027-01-05.md", "# 2027-01-05\n");
    expect(files).toEqual({ "day.md": "# {{title}}\n" });
    const s = useStore.getState();
    expect(s.idToPath["daily/2027-01-05.md"]).toBeUndefined();
    expect(s.noteCache["daily/2027-01-05.md"]).toBeUndefined();
    expect(s.closedTabs).toEqual([]);
    expect(calls("discard_untouched_note")[0].folders).toEqual(["daily"]);
  });

  it("keeps one that was written in", async () => {
    await open();
    files["2027-01-05.md"] = "Something";
    await leave("2027-01-05.md", "Something");
    expect(files["2027-01-05.md"]).toBe("Something");
    expect(useStore.getState().idToPath["2027-01-05.md"]).toBeDefined();
  });

  it("keeps one that is still open in another tab", async () => {
    await open();
    await useStore.getState().leaveNote("2027-01-05.md", "");
    expect(files).toHaveProperty(["2027-01-05.md"]);
  });

  it("keeps empty ones that were there before the folder was opened", async () => {
    files["2027-01-05.md"] = "";
    await useStore.getState().loadVault();
    await open();
    await leave("2027-01-05.md", "");
    expect(files).toHaveProperty(["2027-01-05.md"]);
    // The same for one made here, once the folder has been opened again.
    await open(6);
    resetNoteSession();
    await leave("2027-01-06.md", "");
    expect(files).toHaveProperty(["2027-01-06.md"]);
  });

  it("makes it again when it is asked for while the last one is being removed", async () => {
    await open();
    const left = leave("2027-01-05.md", "");
    await open();
    await left;
    expect(files).toHaveProperty(["2027-01-05.md"]);
    expect(shown()).toBe("2027-01-05.md");
    expect(calls("create_daily_note")).toHaveLength(2);
  });
});

it("goes to the nearest daily note before and after, and stays where there is none", async () => {
  for (const d of ["2026-12-30", "2027-01-05", "2027-02-01"]) files[`${d}.md`] = d;
  files["plans.md"] = "";
  await useStore.getState().loadVault();
  await open();
  const go = useStore.getState().openNearestDaily;
  await go("next");
  expect(shown()).toBe("2027-02-01.md");
  await go("next");
  expect(shown()).toBe("2027-02-01.md");
  await go("previous");
  await go("previous");
  expect(shown()).toBe("2026-12-30.md");
});

it("leaves a folder's settings behind with the folder", async () => {
  await useStore.getState().loadDaily();
  info = { own: { ...none, folder: "other" }, obsidian: none, obsidian_folder: false };
  await useStore.getState().applyTarget({ kind: "folder", path: "/other" });
  expect(useStore.getState().daily?.own.folder).toBe("other");
  await useStore.getState().applyTarget(null);
  expect(useStore.getState().daily).toBeNull();
});

describe("after a move", () => {
  /** What the backend makes of it. */
  const follow = (own: Partial<DailyNotesInfo["own"]>) => { info = { ...info, own: { ...info.own, ...own } }; };
  beforeEach(async () => {
    toast.mockReset();
    info = { own: none, obsidian: { ...none, folder: "daily", template: "t/day" }, obsidian_folder: true };
    await useStore.getState().loadDaily();
  });

  it("uses the new place, and says that Obsidian still has the old one", async () => {
    follow({ folder: "journal" });
    await useStore.getState().followDailyMove();
    expect(useStore.getState().daily?.own.folder).toBe("journal");
    expect(toast.mock.calls.map(([title, { description }]) => [title, description])).toEqual([
      ['Obsidian still looks for daily notes in "daily"', 'Glade now uses "journal". Change it in Obsidian\'s daily notes settings too.'],
    ]);
    // Said once: from now on it is Glade's own.
    follow({ folder: "log" });
    await useStore.getState().followDailyMove();
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("says nothing when the move has nothing to do with them, or the value was Glade's own", async () => {
    await useStore.getState().followDailyMove();
    info.obsidian = none;
    follow({ folder: "daily" });
    await useStore.getState().loadDaily();
    follow({ folder: "journal" });
    await useStore.getState().followDailyMove();
    expect(toast).not.toHaveBeenCalled();
  });

  it("lets the backend know of a move by another program", async () => {
    await useStore.getState().followExternalMove("daily", "journal");
    expect(calls("follow_external_move")).toEqual([{ from: "daily", to: "journal" }]);
  });
});
