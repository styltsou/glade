import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { VaultEntry } from "@/types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));

import { dragGhost } from "@/lib/paneDnd";
import { useStore } from "@/store";
import { CalendarView } from "./CalendarView";

const initial = useStore.getState();
const actions = { openDaily: vi.fn(async () => {}), openNote: vi.fn(async () => {}), changeNoteDate: vi.fn(async () => {}), newNoteOn: vi.fn(async () => {}), loadDaily: vi.fn(async () => null) };
let host: HTMLElement;
let root: Root;

const note = (path: string, date: string | null = null): VaultEntry => ({ id: path, name: path.split("/").pop()!.replace(".md", ""), path, is_dir: false, children: [], modified: null, created_at: null, tags: [], date });
const entries = [
  { ...note("daily"), is_dir: true, children: [note("daily/2027-01-05.md")] },
  ...["Alpha", "Beta", "Gamma", "Delta"].map((name) => note(`${name}.md`, "2027-01-05")),
  note("Trip.md", "2027-01-08T09:30"),
];
const cell = (key: string) => host.querySelector<HTMLElement>(`[data-day="${key}"]`)!;
const text = (key: string) => [...cell(key).querySelectorAll(`button:not([aria-label="New note on this day"])`)].map((button) => button.textContent);
const press = (key: string, init: KeyboardEventInit = {}) => act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init })));
const button = (name: string) => [...document.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name)!;
const title = () => host.querySelector("h1")!.textContent;
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
const today = { year: 2027, month: 1, day: 12 };

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ now: new Date(2027, 0, 12, 10), toFake: ["Date"] });
  Object.values(actions).forEach((action) => action.mockClear());
  const none = { folder: null, format: null, template: null };
  useStore.setState({
    ...initial, ...actions, target: { kind: "folder", path: "/notes" }, isVaultLoaded: true, entries, weekStart: "monday",
    daily: { own: { folder: "daily", format: null, template: null }, obsidian: none, obsidian_folder: false },
  }, true);
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><CalendarView root="/notes" /></TooltipProvider>));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  useStore.setState(initial, true);
});

it("shows the month with its notes, and today", () => {
  expect(title()).toBe("January 2027");
  expect(cell("2027-01-12").getAttribute("aria-current")).toBe("date");
  expect(text("2027-01-05")).toEqual(["Alpha", "Beta", "2 more"]);
  expect(text("2027-01-08")).toEqual(["Trip09:30"]);
  expect(cell("2027-01-05").getAttribute("aria-label")).toBe("Tuesday, January 5, 2027, daily note, 4 other notes");
  expect(cell("2027-01-08").getAttribute("aria-label")).toBe("Friday, January 8, 2027, 1 note");
});

it("opens a day's daily note and its notes, with the sidebar's keys", async () => {
  await act(async () => cell("2027-01-06").click());
  expect(actions.openDaily).toHaveBeenLastCalledWith({ year: 2027, month: 1, day: 6 }, "calendar");
  // The plus adds another note instead, also on a day that has its daily one.
  await act(async () => cell("2027-01-05").querySelector<HTMLElement>('[aria-label="New note on this day"]')!.click());
  expect(actions.newNoteOn).toHaveBeenCalledExactlyOnceWith({ year: 2027, month: 1, day: 5 }, "calendar");
  await act(async () => cell("2027-01-08").querySelector<HTMLElement>("[data-note]")!.click());
  expect(actions.openNote).toHaveBeenLastCalledWith("Trip.md", "calendar");
  const on = (target: Element, type: string, init: MouseEventInit) => act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init })));
  const trip = cell("2027-01-08").querySelector("[data-note]")!;
  await on(trip, "click", { ctrlKey: true });
  expect(actions.openNote).toHaveBeenLastCalledWith("Trip.md", "tab");
  actions.openNote.mockClear();
  await on(trip, "auxclick", { button: 1 });
  expect(actions.openNote).toHaveBeenLastCalledWith("Trip.md", "tab");
  await on(trip, "auxclick", { button: 2 });
  expect(actions.openNote).toHaveBeenCalledTimes(1);
  await act(async () => void cell("2027-01-08").querySelector<HTMLElement>("[data-note]")!.dispatchEvent(new MouseEvent("click", { bubbles: true, altKey: true })));
  expect(actions.openNote).toHaveBeenLastCalledWith("Trip.md", "side");
  expect(actions.openDaily).toHaveBeenCalledTimes(1);
});

it("goes to other months and back to today", async () => {
  await act(async () => button("Next month").click());
  await act(async () => button("Next month").click());
  expect(title()).toBe("March 2027");
  await act(async () => button("Today").click());
  expect(title()).toBe("January 2027");
  await act(async () => button("Previous month").click());
  expect(title()).toBe("December 2026");
});

it("goes to a month far away from its title", async () => {
  const picker = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Go to month"]');
  const months = () => [...picker()!.querySelectorAll<HTMLElement>('[role="gridcell"]')];
  const on = () => document.activeElement!.getAttribute("aria-label");
  await act(async () => button("January 2027").click());
  expect(months()[0].getAttribute("aria-selected")).toBe("true");
  expect(months()[0].getAttribute("aria-current")).toBe("date");
  expect(on()).toBe("January 2027");

  // Looking at other years changes nothing yet.
  await act(async () => button("Previous year").click());
  await act(async () => button("Previous year").click());
  expect(title()).toBe("January 2027");
  await act(async () => button("September 2025").click());
  expect(title()).toBe("September 2025");
  expect(picker()).toBeNull();

  await act(async () => button("September 2025").click());
  for (const [key, month] of [["ArrowRight", "October 2025"], ["ArrowDown", "January 2026"], ["PageDown", "January 2027"], ["ArrowUp", "October 2026"], ["Home", "January 2027"], ["PageUp", "January 2026"]]) {
    await press(key);
    expect(on(), key).toBe(month);
  }
  expect(months().filter((m) => m.tabIndex === 0)).toHaveLength(1);
  await act(async () => (document.activeElement as HTMLElement).click());
  expect(title()).toBe("January 2026");
});

it("is used from the keyboard", async () => {
  act(() => cell("2027-01-12").focus());
  for (const [key, init, day] of [
    ["ArrowLeft", {}, "2027-01-11"], ["ArrowUp", {}, "2027-01-04"], ["ArrowUp", {}, "2026-12-28"],
    ["PageDown", {}, "2027-01-28"], ["PageDown", { shiftKey: true }, "2028-01-28"], ["Home", {}, "2027-01-12"],
  ] as const) {
    await press(key, init);
    expect((document.activeElement as HTMLElement).dataset.day, key).toBe(day);
  }
  expect(host.querySelectorAll('[data-day][tabindex="0"]')).toHaveLength(1);
});

it("lists a whole day, and changes a note's date from it", async () => {
  useStore.setState({ calendarAt: { day: { ...today, day: 5 }, month: today } });
  await act(async () => cell("2027-01-05").focus());
  await press("Enter");
  const list = document.querySelector('[role="dialog"]')!;
  expect([...list.querySelectorAll("[data-row]")].map((row) => row.textContent)).toEqual(["Daily note", "Alpha", "Beta", "Delta", "Gamma", "New note on this day"]);
  expect(document.activeElement!.textContent).toBe("Daily note");
  await press("ArrowDown");
  expect(document.activeElement!.textContent).toBe("Alpha");
  await act(async () => button("Change the date of Alpha").click());
  expect(document.querySelector<HTMLInputElement>('input[aria-label="Date"]')!.value).toBe("2027-01-05");
  const picker = document.querySelector('[role="dialog"][aria-label="Change the date of Alpha"]')!;
  await act(async () => picker.querySelector<HTMLElement>('[data-day="2027-01-20"]')!.click());
  expect(actions.changeNoteDate).toHaveBeenCalledExactlyOnceWith("Alpha.md", "2027-01-05", { year: 2027, month: 1, day: 20 });
});

it("offers what a day and a note can do", async () => {
  const menu = async (target: Element) => {
    await act(async () => void target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
    return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  };
  let items = await menu(cell("2027-01-06"));
  expect(items.map((item) => item.textContent)).toEqual(["Create daily note", "New note on this day"]);
  await act(async () => items[1].click());
  expect(actions.newNoteOn).toHaveBeenCalledWith({ year: 2027, month: 1, day: 6 }, "calendar");
  items = await menu(cell("2027-01-08").querySelector<HTMLElement>("[data-note]")!);
  expect(items.map((item) => item.textContent)).toEqual(["Open", "Open in new tabCtrl+Click", "Open to the sideAlt+Click", "Change date", "Remove from calendar"]);
  await act(async () => items[4].click());
  expect(actions.changeNoteDate).toHaveBeenCalledWith("Trip.md", "2027-01-08T09:30", null);
});

it("changes a note's date from a second level of its menu", async () => {
  await act(async () => void cell("2027-01-08").querySelector("[data-note]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  const trigger = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Change date")!;
  await act(async () => trigger.focus());
  await press("ArrowRight");
  expect((document.activeElement as HTMLElement).dataset.day).toBe("2027-01-08");
  // The picker's keys are its own: the arrows go between days and don't close the level.
  await press("ArrowLeft");
  expect((document.activeElement as HTMLElement).dataset.day).toBe("2027-01-07");
  await press("ArrowDown");
  await press("Enter");
  expect(actions.changeNoteDate).toHaveBeenCalledExactlyOnceWith("Trip.md", "2027-01-08T09:30", { year: 2027, month: 1, day: 14 });
  expect(document.querySelector('[role="menu"]')).toBeNull();
});

it("drags a note to another day, unless Escape is pressed", async () => {
  const row = () => cell("2027-01-08").querySelector<HTMLElement>("[data-note]")!;
  const pointer = (type: string, target: EventTarget, x: number) => act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: 0, button: 0 })));
  const under = vi.fn(() => cell("2027-01-15"));
  document.elementFromPoint = under as never;
  await pointer("pointerdown", row(), 0);
  await pointer("pointermove", window, 50);
  await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
  await pointer("pointerup", window, 50);
  expect(actions.changeNoteDate).not.toHaveBeenCalled();
  await pointer("pointerdown", row(), 0);
  await pointer("pointermove", window, 50);
  await pointer("pointerup", window, 50);
  expect(actions.changeNoteDate).toHaveBeenCalledExactlyOnceWith("Trip.md", "2027-01-08T09:30", { year: 2027, month: 1, day: 15 });
});

it("drags a tinted copy of the note, kept where it was taken", async () => {
  const row = cell("2027-01-08").querySelector<HTMLElement>("[data-note]")!;
  row.getBoundingClientRect = () => new DOMRect(100, 200, 150, 20);
  document.elementFromPoint = (() => null) as never;
  const pointer = (type: string, target: EventTarget, x: number, y: number) => act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 })));
  await pointer("pointerdown", row, 110, 205);
  await pointer("pointermove", window, 160, 255);
  const ghost = dragGhost.get() as { x: number; y: number; look: ReactNode };
  expect([ghost.x, ghost.y]).toEqual([150, 250]);
  const look = document.body.appendChild(document.createElement("div"));
  const drawn = createRoot(look);
  await act(async () => drawn.render(<>{ghost.look}</>));
  expect(look.textContent).toBe(row.textContent);
  // The note's own classes, with the accent's tint for its shade.
  const copy = (look.firstElementChild!.firstElementChild as HTMLElement).className.split(" ");
  expect(copy).toContain("bg-primary/15");
  expect(row.className.split(" ").filter((c) => !copy.includes(c))).toEqual(["bg-foreground/[0.055]", "opacity-40"]);
  act(() => drawn.unmount());
  look.remove();
  await pointer("pointerup", window, 160, 255);
  expect(dragGhost.get()).toBeNull();
});

it("closes the date level once the pointer has left it, but not while a date is typed", async () => {
  await act(async () => void cell("2027-01-08").querySelector("[data-note]")!.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  const trigger = document.querySelector<HTMLElement>("[data-date-item]")!;
  const level = () => document.querySelector<HTMLElement>("[data-date-level]");
  // React makes enter and leave out of over and out.
  const move = (type: "pointerover" | "pointerout", target: Element) => act(async () => void target.dispatchEvent(new MouseEvent(type, { bubbles: true, relatedTarget: document.body })));
  const wait = () => act(async () => void (await new Promise((done) => setTimeout(done, 200))));
  await act(async () => trigger.click());
  // Across from the item to the picker.
  await move("pointerout", trigger);
  await move("pointerover", level()!);
  await wait();
  expect(level()).not.toBeNull();
  await act(async () => level()!.querySelector("input")!.focus());
  await move("pointerout", level()!);
  await wait();
  expect(level()).not.toBeNull();
  await act(async () => level()!.querySelector<HTMLElement>('[aria-label="Next month"]')!.focus());
  await move("pointerover", level()!);
  await move("pointerout", level()!);
  await wait();
  expect(level()).toBeNull();
  // The menu itself stays, with the keyboard.
  expect(document.activeElement!.getAttribute("role")).toBe("menu");
});

it("looks around with the date field, and only a day cell sets the date", async () => {
  useStore.setState({ calendarAt: { day: { ...today, day: 5 }, month: today } });
  await act(async () => cell("2027-01-05").focus());
  await press("Enter");
  await act(async () => button("Change the date of Alpha").click());
  const picker = () => document.querySelector<HTMLElement>('[role="dialog"][aria-label="Change the date of Alpha"]')!;
  const field = () => picker().querySelector("input")!;
  const type = (value: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field(), value);
    field().dispatchEvent(new Event("input", { bubbles: true }));
  });
  const shown = () => picker().querySelector('[role="grid"]')!.getAttribute("aria-label");
  const marked = () => [...picker().querySelectorAll("[data-day]")].filter((el) => el.className.includes("ring-primary/60")).map((el) => el.getAttribute("data-day"));
  await type("2028");
  expect(shown()).toBe("January 2028");
  await type("2028-3");
  expect(shown()).toBe("March 2028");
  expect(marked()).toEqual([]);
  await type("2028-03-15");
  expect(marked()).toEqual(["2028-03-15"]);
  await act(async () => field().focus());
  await press("Enter");
  expect(actions.changeNoteDate).not.toHaveBeenCalled();
  expect((document.activeElement as HTMLElement).dataset.day).toBe("2028-03-15");
  await act(async () => picker().querySelector<HTMLElement>('[data-day="2028-03-15"]')!.click());
  expect(actions.changeNoteDate).toHaveBeenCalledExactlyOnceWith("Alpha.md", "2027-01-05", { year: 2028, month: 3, day: 15 });
});

it("says what appears here while there is nothing", async () => {
  expect(host.textContent).not.toContain("Click a day");
  await act(async () => useStore.setState({ entries: [note("plain.md")] }));
  expect(host.textContent).toContain("Click a day to start its daily note.");
});

it("moves on to the next day at midnight, and on waking up", async () => {
  vi.useRealTimers();
  act(() => root.unmount());
  vi.useFakeTimers({ now: new Date(2027, 0, 31, 23, 59, 58) });
  root = createRoot(host);
  const marked = () => host.querySelector('[aria-current="date"]')!.getAttribute("data-day");
  await act(async () => root.render(<TooltipProvider><CalendarView root="/notes" /></TooltipProvider>));
  expect(marked()).toBe("2027-01-31");
  await act(async () => void vi.advanceTimersByTime(3000));
  expect([marked(), title()]).toEqual(["2027-02-01", "February 2027"]);
  // The computer slept through the next one: no timer ran.
  vi.setSystemTime(new Date(2027, 1, 3, 8));
  await act(async () => void window.dispatchEvent(new Event("focus")));
  expect(marked()).toBe("2027-02-03");
});

it("starts weeks on either day", async () => {
  const first = () => host.querySelector('[role="columnheader"]')!.getAttribute("aria-label");
  expect(first()).toBe("Monday");
  await act(async () => useStore.setState({ weekStart: "sunday" }));
  expect([first(), host.querySelector("[data-day]")!.getAttribute("data-day")]).toEqual(["Sunday", "2026-12-27"]);
});

it("keeps what a menu is about lit while the menu is open", async () => {
  const lit = (el: Element, shade: string) => el.className.split(" ").includes(shade);
  const open = (target: Element) => act(async () => void target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  const close = () => act(async () => void document.querySelector('[role="menu"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
  await open(cell("2027-01-06"));
  expect(lit(cell("2027-01-06"), "bg-foreground/[0.04]")).toBe(true);
  await close();
  expect(lit(cell("2027-01-06"), "bg-foreground/[0.04]")).toBe(false);
  // A note's menu lights the note, not its day.
  const trip = cell("2027-01-08").querySelector("[data-note]")!;
  await open(trip);
  expect(lit(trip, "bg-foreground/[0.11]")).toBe(true);
  expect(lit(cell("2027-01-08"), "bg-foreground/[0.04]")).toBe(false);
  await close();
  expect(lit(trip, "bg-foreground/[0.11]")).toBe(false);
});

it("changes a date from the same menu in a day's list, and closes the list", async () => {
  useStore.setState({ calendarAt: { day: { ...today, day: 5 }, month: today } });
  await act(async () => cell("2027-01-05").focus());
  await press("Enter");
  const row = [...document.querySelectorAll('[role="dialog"] [data-row]')].find((el) => el.textContent === "Alpha")!;
  await act(async () => void row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })));
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((item) => item.textContent === "Change date")!.focus());
  await press("ArrowRight");
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [data-day="2027-01-20"]')][0].click());
  expect(actions.changeNoteDate).toHaveBeenCalledExactlyOnceWith("Alpha.md", "2027-01-05", { year: 2027, month: 1, day: 20 });
  expect(document.querySelector('[role="menu"], [role="dialog"]')).toBeNull();
});
