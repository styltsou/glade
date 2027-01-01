import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { DailyNotesInfo } from "@/types";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { useStore } from "@/store";
import { DailyNotesSettings } from "./DailyNotesSettings";
import { DailyNotesSetup } from "./DailyNotesSetup";

const initial = useStore.getState();
const none = { folder: null, format: null, template: null };
let info: DailyNotesInfo;
let host: HTMLElement;
let root: Root;

const field = (label: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)
  ?? document.getElementById([...document.querySelectorAll("label")].find((l) => l.textContent === label)!.htmlFor) as HTMLInputElement;
const type = (label: string, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(label), value);
  field(label).dispatchEvent(new Event("input", { bubbles: true }));
});
const press = (name: string) => act(async () => [...document.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!.click());
const enter = (label: string) => act(async () => void field(label).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
const saved = () => invoke.mock.calls.filter(([cmd]) => cmd === "set_daily_notes").map(([, args]) => args.values);
const alerts = () => [...document.querySelectorAll('[role="alert"]')].map((el) => el.textContent);

async function render(element: JSX.Element) {
  await act(async () => root.render(<TooltipProvider>{element}</TooltipProvider>));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  info = { own: none, obsidian: none, obsidian_folder: false };
  invoke.mockReset().mockImplementation(async (cmd: string, args: any) => {
    if (cmd === "get_daily_notes") return info;
    if (cmd === "set_daily_notes") return void (info = { ...info, own: args.values });
    if (cmd === "read_note_raw") {
      if (args.path !== "templates/day.md") throw "Not found: no";
      return "";
    }
    return [];
  });
  useStore.setState({ ...initial, target: { kind: "folder", path: "/home/me/Notes" }, openDaily: vi.fn(async () => {}) }, true);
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
  expect([field("Folder").value, field("Date format").value, field("Template").value]).toEqual(["daily", "YYYY-MM-DD", ""]);
  expect(document.body.textContent).toContain("daily/2027-01-05.md");
  await press("Create note");
  expect(saved()).toEqual([{ folder: "daily", format: "YYYY-MM-DD", template: "" }]);
  expect(useStore.getState().dailySetup).toBeNull();
  expect(useStore.getState().openDaily).toHaveBeenCalledWith(day, undefined);
});

it("saves nothing while something is wrong, and says what", async () => {
  useStore.setState({ daily: info, dailySetup: { day, missingTemplate: null } });
  await render(<DailyNotesSetup />);
  await type("Folder", "../out");
  await type("Date format", "YYYY-ww");
  await type("Template", "nowhere");
  await press("Create note");
  expect(saved()).toEqual([]);
  expect(alerts()).toEqual([expect.stringContaining("inside this folder"), expect.stringContaining("“w”"), "There is no note at nowhere.md"]);
  await type("Folder", "");
  await type("Date format", "");
  await type("Template", "templates/day");
  await press("Create note");
  expect(saved()).toEqual([{ folder: "", format: "YYYY-MM-DD", template: "templates/day" }]);
});

it("names the letter in Obsidian's format that it can't use", async () => {
  info = { own: none, obsidian: { ...none, folder: "journal", format: "gggg-[W]ww" }, obsidian_folder: true };
  useStore.setState({ daily: info, dailySetup: { day, missingTemplate: null } });
  await render(<DailyNotesSetup />);
  expect(alerts()).toEqual([expect.stringContaining("“g”")]);
  await type("Date format", "YYYY-MM-DD");
  await press("Create note");
  // The folder goes on following Obsidian.
  expect(saved()).toEqual([{ folder: null, format: "YYYY-MM-DD", template: "" }]);
});

it("changes and resets the open folder's settings", async () => {
  info = { own: { ...none, format: "DD-MM-YYYY" }, obsidian: { ...none, folder: "journal" }, obsidian_folder: true };
  await render(<DailyNotesSettings />);
  expect(document.querySelector("h3")?.textContent).toBe("Daily notes in “Notes”");
  expect(field("Folder").value).toBe("journal");
  expect(document.body.textContent).toContain("Set in Obsidian.");

  await type("Folder", "days");
  await enter("Folder");
  expect(saved().pop()).toEqual({ folder: "days", format: "DD-MM-YYYY", template: "" });
  expect(document.body.textContent).not.toContain("Set in Obsidian.");

  await press("Reset folder");
  expect(saved().pop().folder).toBeNull();
  expect(field("Folder").value).toBe("journal");

  await type("Date format", "MM-DD");
  await enter("Date format");
  expect(alerts()).toEqual([expect.stringContaining("no year")]);
  expect(saved()).toHaveLength(2);
});

it("keeps the suggested folder when another setting is filled in first", async () => {
  await render(<DailyNotesSettings />);
  await type("Date format", "YYYYMMDD");
  await enter("Date format");
  expect(saved()).toEqual([{ folder: "daily", format: "YYYYMMDD", template: "" }]);
});

it("has no settings without a folder", async () => {
  useStore.setState({ target: { kind: "file", path: "/home/me/a.md" } });
  await render(<DailyNotesSettings />);
  expect(host.textContent).toBe("");
});
