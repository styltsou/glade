import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { DailyNotesInfo, VaultEntry } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useStore } from "@/store";
import { NoteOnDialog } from "./calendar/NoteOnDialog";
import { CalendarNotesSettings, DailyNotesSettings } from "./DailyNotesSettings";
import { DailyNotesSetup } from "./DailyNotesSetup";

const initial = useStore.getState();
const none = { folder: null, format: null, template: null };
let info: DailyNotesInfo;
let entries: VaultEntry[];
let host: HTMLElement;
let root: Root;

const field = (label: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${label}"], button[aria-label="${label}"]`)
  ?? document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor) as HTMLInputElement;
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent!.trim()) === name)!.click());
const key = (key: string, at: Element = document.activeElement!) => act(async () => void at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));
const rows = () => [...document.querySelectorAll("[cmdk-item]")];
const row = (name: string) => rows().find((el) => el.textContent!.startsWith(name)) as HTMLElement;
const click = (el: HTMLElement) => act(async () => el.click());
/** Radix opens a select with the pointer, which jsdom has no events for, or with a key. */
const choose = async (format: string) => {
  await key("Enter", field("Date format"));
  const option = [...document.querySelectorAll('[role="option"]')].find((el) => el.textContent!.endsWith(format))!;
  await act(async () => (option as HTMLElement).focus());
  await key("Enter", option);
};
const folder = (path: string, children: VaultEntry[] = []) => ({ name: path.split("/").pop()!, path, is_dir: true, children }) as VaultEntry;
const FOLDERS = [folder("trips", [folder("trips/2027")]), folder("work")];
const note = (path: string) => ({ name: path.split("/").pop()!, path, is_dir: false, children: [], tags: [] }) as unknown as VaultEntry;
const WITH_TEMPLATE = [...FOLDERS, folder("templates", [note("templates/day.md")])];
const made = () => invoke.mock.calls.filter(([cmd]) => cmd === "create_folder").map(([, args]) => args.path);
const saved = () => invoke.mock.calls.filter(([cmd]) => cmd === "set_daily_notes").map(([, args]) => args.values);
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent);

async function render(element: JSX.Element) {
  await act(async () => root.render(<TooltipProvider>{element}</TooltipProvider>));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // As in newer Chromium.
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as Element["scrollIntoView"];
  globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} };
  info = { own: none, obsidian: none, obsidian_folder: false };
  entries = FOLDERS;
  invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
    if (cmd === "get_daily_notes") return info;
    if (cmd === "set_daily_notes") return void (info = { ...info, own: args.values });
    if (cmd === "set_daily_folder_hidden") return void (info = { ...info, hidden: args.hidden });
    if (cmd === "set_calendar_notes") return void (info = { ...info, calendar: args.values });
    if (cmd === "create_note_with") return { id: args.path, path: args.path, title: "", body: "", preview: "", tags: [], created: null, updated: null };
    if (cmd === "read_note_raw") {
      if (!/^templates\/(day|daily 2)\.md$/i.test(args.path)) throw "Not found: no";
      return "";
    }
    if (cmd === "create_folder") {
      if (args.path === "full") throw "No space left on device";
      entries = [...entries, folder(args.path)];
      return;
    }
    if (cmd === "list_vault") return entries;
    return [];
  });
  useStore.setState({ ...initial, target: { kind: "folder", path: "/home/me/Notes" }, entries: FOLDERS, openDaily: vi.fn(async () => {}) }, true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  useStore.setState(initial, true);
});

const day = { year: 2027, month: 1, day: 5 };

it("suggests a folder of its own, and remembers the answer before making the note", async () => {
  useStore.setState({ daily: info, dailySetup: { day, missingTemplate: null } });
  await render(<DailyNotesSetup />);
  expect([field("Folder").textContent, field("Date format").textContent, field("Template").textContent]).toEqual(["daily", "2027-01-05", "None"]);
  // Enter takes the suggestion.
  expect(document.activeElement?.textContent).toBe("Create note");
  expect(document.body.textContent).toContain("daily/2027-01-05.md");
  await press("Create note");
  expect(saved()).toEqual([{ folder: "daily", format: "YYYY-MM-DD", template: "" }]);
  expect(useStore.getState().dailySetup).toBeNull();
  expect(useStore.getState().openDaily).toHaveBeenCalledWith(day, undefined);
});

it("saves nothing while something is wrong, and says what", async () => {
  info = { ...info, own: { ...none, template: "nowhere" } };
  useStore.setState({ daily: info, entries: WITH_TEMPLATE, dailySetup: { day, missingTemplate: null } });
  await render(<DailyNotesSetup />);
  await press("Create note");
  expect(saved()).toEqual([]);
  expect(alerts()).toEqual(["There is no note at nowhere.md"]);
  await click(field("Folder"));
  await click(row("Root folder"));
  await click(field("Template"));
  await click(row("day"));
  await press("Create note");
  expect(saved()).toEqual([{ folder: "", format: "YYYY-MM-DD", template: "templates/day.md" }]);
});

it("names the letter in Obsidian's format that it can't use", async () => {
  info = { own: none, obsidian: { ...none, folder: "journal", format: "gggg-[W]ww" }, obsidian_folder: true };
  useStore.setState({ daily: info, dailySetup: { day, missingTemplate: null } });
  await render(<DailyNotesSetup />);
  expect(alerts()).toEqual([expect.stringContaining("“g”")]);
  expect(field("Date format").textContent).toBe("Choose a format");
  expect(document.activeElement).toBe(field("Date format"));
  await choose("YYYY-MM-DD");
  await press("Create note");
  // The folder goes on following Obsidian.
  expect(saved()).toEqual([{ folder: null, format: "YYYY-MM-DD", template: "" }]);
});

it("changes and resets the open folder's settings", async () => {
  info = { own: { ...none, format: "DD-MM-YYYY" }, obsidian: { ...none, folder: "journal" }, obsidian_folder: true };
  await render(<DailyNotesSettings />);
  expect(document.querySelector("h3")?.textContent).toBe("Daily notes in “Notes”");
  expect(field("Folder").textContent).toBe("journal");
  expect(document.body.textContent).toContain("Set in Obsidian.");

  await click(field("Folder"));
  await click(row("2027"));
  expect(saved().pop()).toEqual({ folder: "trips/2027", format: "DD-MM-YYYY", template: "" });
  expect(document.body.textContent).not.toContain("Set in Obsidian.");

  await press("Reset folder");
  expect(saved().pop().folder).toBeNull();
  expect(field("Folder").textContent).toBe("journal");

});

it("makes a template from the list, without replacing one, and opens it", async () => {
  const openNote = vi.fn(async () => {});
  entries = [...FOLDERS, folder("Templates", [note("Templates/daily.md")])];
  useStore.setState({ entries, openNote, settingsOpen: true });
  await render(<DailyNotesSettings />);
  await click(field("Template"));
  expect(rows().map((el) => el.textContent)).toEqual(["None", "dailyTemplates"]);
  await press("New template");
  const [, args] = invoke.mock.calls.find(([cmd]) => cmd === "create_note_with")!;
  expect(args).toEqual({ path: "Templates/daily 2.md", content: expect.stringContaining("{{date:") });
  expect(made()).toEqual([]);
  expect(saved().pop().template).toBe("Templates/daily 2.md");
  expect(openNote).toHaveBeenCalledWith("Templates/daily 2.md", "tab");
  expect(useStore.getState().settingsOpen).toBe(false);
});

it("sets where the calendar's notes go, and asks with that folder suggested", async () => {
  const createNote = vi.fn(async () => null);
  useStore.setState({ createNote });
  await render(<><CalendarNotesSettings /><NoteOnDialog /></>);
  await act(async () => void (await useStore.getState().loadDaily()));
  await click(field("New notes go in"));
  await click(row("work"));
  await useStore.getState().newNoteOn(day);
  expect(createNote).toHaveBeenLastCalledWith("work", "---\ndate: 2027-01-05\n---\n", "calendar");

  await click(field("Ask where each time"));
  await act(async () => void (await useStore.getState().newNoteOn(day, "tab")));
  expect(createNote).toHaveBeenCalledTimes(1);
  expect(document.querySelector('[role="dialog"] h2')?.textContent).toBe("New note on Tuesday, January 5");
  expect(row("work").querySelector('[aria-label="Chosen"]')).not.toBeNull();
  await click(row("2027"));
  expect(createNote).toHaveBeenLastCalledWith("trips/2027", expect.any(String), "tab");
  expect(useStore.getState().noteOnAsking).toBeNull();
});

it("keeps the suggested folder when another setting is filled in first", async () => {
  await render(<DailyNotesSettings />);
  await choose("YYYYMMDD");
  expect(saved()).toEqual([{ folder: "daily", format: "YYYYMMDD", template: "" }]);
});

it("offers Reset only for what differs from the default, and goes back to it", async () => {
  info = { ...info, own: { folder: "daily", format: "YYYY-MM-DD", template: "" } };
  await render(<DailyNotesSettings />);
  const resets = () => [...document.querySelectorAll('[aria-label^="Reset "]')].map((button) => button.getAttribute("aria-label"));
  expect(resets()).toEqual([]);
  await choose("YYYYMMDD");
  expect(resets()).toEqual(["Reset date format"]);
  await press("Reset date format");
  await click(field("Folder"));
  await click(row("2027"));
  expect(resets()).toEqual(["Reset folder"]);
  await press("Reset folder");
  // Not to the root, which is what no value of Glade's would mean here.
  expect(saved().pop()).toEqual({ folder: "daily", format: "YYYY-MM-DD", template: "" });
  expect(resets()).toEqual([]);
});

it("can leave the folder out of the sidebar, unless it is the root", async () => {
  info = { ...info, own: { folder: "daily", format: null, template: null } };
  await render(<DailyNotesSettings />);
  const shown = () => document.querySelector<HTMLElement>('[aria-label="Show in sidebar"]');
  expect(shown()?.getAttribute("aria-checked")).toBe("true");
  await click(shown()!);
  expect(shown()?.getAttribute("aria-checked")).toBe("false");
  expect(useStore.getState().daily?.hidden).toBe(true);
  await click(field("Folder"));
  await click(row("Root folder"));
  expect(shown()).toBeNull();
});

it("has no settings without a folder", async () => {
  useStore.setState({ target: { kind: "file", path: "/home/me/a.md" } });
  await render(<DailyNotesSettings />);
  expect(host.textContent).toBe("");
});

it("keeps a format of one's own among the choices", async () => {
  info = { ...info, own: { ...none, format: "YYYY[w]MM-DD" } };
  await render(<DailyNotesSettings />);
  await key("Enter", field("Date format"));
  const options = [...document.querySelectorAll('[role="option"]')];
  expect(options[0].textContent).toMatch(/^\d{4}w\d\d-\d\dYYYY\[w\]MM-DD$/);
  expect(options[0].getAttribute("data-state")).toBe("checked");
});

it("makes a new folder where its button is, and picks it", async () => {
  await render(<DailyNotesSettings />);
  await click(field("Folder"));
  // The suggestion is there before it exists.
  expect(rows().map((el) => el.textContent)).toEqual(["Root folderNotes", "dailyNot created yet", "trips", "2027", "work"]);

  await press("New folder in trips");
  const name = document.activeElement as HTMLInputElement;
  expect([name.tagName, name.getAttribute("aria-label")]).toEqual(["INPUT", "New folder in trips"]);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(name, "log");
    name.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key("Enter");
  expect(made()).toEqual(["trips/log"]);
  expect(saved()).toEqual([expect.objectContaining({ folder: "trips/log" })]);
  expect(rows()).toEqual([]);
});

it("finds or creates a folder by typing", async () => {
  await render(<DailyNotesSettings />);
  await click(field("Folder"));
  const search = document.querySelector<HTMLInputElement>("[cmdk-input]")!;
  const find = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
    search.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await find("trips");
  expect(rows().map((el) => el.textContent)).toEqual(["trips", "2027trips"]);

  // What is wrong is said there, and the list stays.
  for (const [name, problem] of [["../out", "inside this folder"], ["ab:c", "can't contain :"], ["full", "No space left"]]) {
    await find(name);
    await key("Enter", search);
    expect(alerts()).toEqual([expect.stringContaining(problem)]);
  }
  expect(saved()).toEqual([]);

  await find("work/days");
  await key("Enter", search);
  expect(made()).toEqual(["full", "work/days"]);
  expect(saved()).toEqual([expect.objectContaining({ folder: "work/days" })]);
});

it("goes one step back with Escape", async () => {
  await render(<DailyNotesSettings />);
  await click(field("Folder"));
  await press("New folder");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("New folder name");
  await key("Escape");
  expect(document.activeElement).toBe(document.querySelector("[cmdk-input]"));
  await key("Escape");
  expect(rows()).toEqual([]);
});
